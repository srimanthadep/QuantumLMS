import { randomUUID } from "node:crypto"
import type { FastifyInstance } from "fastify"
import { and, eq, isNull, sql } from "drizzle-orm"
import { z } from "zod"
import type { AppContext } from "../context.js"
import type { AuthUser } from "../auth/users.js"
import type { Tx } from "../db/client.js"
import { audit_events, cohort_batches, live_recording_segments, live_sessions, media_assets, processing_jobs, recordings, users } from "../db/schema.js"
import { conflict, forbidden, notFound } from "../errors.js"
import { me, parse } from "../http.js"
import { expiry } from "../recordings/service.js"
import { videoKey } from "../storage/storage.js"
import { MEETING_NAME, sessionFor } from "./access.js"

/**
 * Automatic class recording. The host's browser records the class and uploads it in pieces of a few seconds while the class
 * runs. When the class is over, the pieces become the class's recording: the media worker joins and processes them, and the
 * administrators get an approval request. Nobody presses anything, and a closed browser loses only its last seconds.
 */

const PART_BYTES = 64 * 1024 * 1024
/** A recorder sends a piece about every ten seconds; one silent for longer than this has gone. */
const SILENT_MS = 60_000

const recordingNow = (sessionId: string, now = Date.now()) => and(eq(live_recording_segments.session_id, sessionId), isNull(live_recording_segments.ended_at), sql`${live_recording_segments.last_seen_at} > ${new Date(now - SILENT_MS)}`)

/** Whether this host's browser should start recording as they walk in: nobody else is, and it is their class to record. */
export async function shouldRecord(ctx: AppContext, u: AuthUser, session: typeof live_sessions.$inferSelect) {
  // An administrator looking in on a batch's class isn't asked; the teacher is. A class without a batch has no teacher of its own.
  if (u.role === "Student" || (u.role !== "Teacher" && session.batch_id)) return false
  const [other] = await ctx.db.select({ id: live_recording_segments.id }).from(live_recording_segments).where(and(recordingNow(session.id), sql`${live_recording_segments.user_id} <> ${u.id}::uuid`)).limit(1)
  return !other
}

async function ownSegment(tx: Tx, u: AuthUser, sessionId: string, id: string) {
  const [segment] = await tx.select().from(live_recording_segments).where(and(eq(live_recording_segments.id, parse(z.string().uuid(), id)), eq(live_recording_segments.session_id, sessionId))).for("update")
  if (!segment) throw notFound("Recording not found")
  if (segment.user_id !== u.id) throw forbidden("Someone else is recording this class")
  if (segment.asset_id) throw conflict("This recording was already sent for approval")
  return segment
}

export async function classRecordingRoutes(scope: FastifyInstance, ctx: AppContext) {
  scope.post<{ Params: { id: string } }>("/sessions/:id/live-room/recording", async (req) => {
    const u = me(req)
    const { session: hint, batch } = await sessionFor(ctx.db, u, req.params.id, true)
    return ctx.db.transaction(async (tx) => {
      const [session] = await tx.select().from(live_sessions).where(eq(live_sessions.id, hint.id)).for("update")
      if (["Ended", "Cancelled"].includes(session.status)) throw conflict("This class has ended or was cancelled")
      const [active] = await tx.select().from(live_recording_segments).where(recordingNow(session.id))
      if (active && active.user_id !== u.id) throw conflict("This class is already being recorded")
      // The same person again: they reloaded the page.
      if (active) await tx.update(live_recording_segments).set({ ended_at: new Date() }).where(eq(live_recording_segments.id, active.id))
      const id = randomUUID()
      const [{ next }] = (await tx.execute(sql`select coalesce(max(position),-1)+1 as next from lms.live_recording_segments where session_id=${session.id}`)).rows as { next: number }[]
      const folder = videoKey(batch.name, session.title, id).replace(/\/original\..*$/, "/parts")
      await tx.insert(live_recording_segments).values({ id, session_id: session.id, user_id: u.id, position: Number(next), folder })
      await tx.insert(audit_events).values({ actor_id: u.id, actor_role: u.role, action: "quantumlive.recording-started", target: session.id, outcome: `part ${Number(next) + 1}` })
      return { id }
    })
  })

  /** Where to put the next piece. Asking for the latest one again is a retry. Works just after the class ends too: that is when the last piece arrives. */
  scope.post<{ Params: { id: string; segment: string } }>("/sessions/:id/live-room/recording/:segment/parts", async (req) => {
    const u = me(req)
    const b = parse(z.object({ position: z.number().int().min(0), bytes: z.number().int().positive().max(PART_BYTES) }), req.body)
    const { session } = await sessionFor(ctx.db, u, req.params.id, true)
    const key = await ctx.db.transaction(async (tx) => {
      const segment = await ownSegment(tx, u, session.id, req.params.segment)
      if (segment.ended_at) throw conflict("This recording has stopped")
      if (b.position !== segment.parts && b.position !== segment.parts - 1) throw conflict("Upload the pieces in order")
      const fresh = b.position === segment.parts
      if (segment.bytes + b.bytes > ctx.config.MEDIA_MAX_UPLOAD_BYTES) throw conflict("This recording has reached its largest size")
      await tx.update(live_recording_segments).set({ last_seen_at: new Date(), ...(fresh ? { parts: b.position + 1, bytes: segment.bytes + b.bytes } : {}) }).where(eq(live_recording_segments.id, segment.id))
      return partKey(segment.folder, b.position)
    })
    return ctx.storage.createUpload({ key, contentType: "video/webm", maxBytes: b.bytes, expectedBytes: b.bytes })
  })

  scope.post<{ Params: { id: string; segment: string } }>("/sessions/:id/live-room/recording/:segment/stop", async (req) => {
    const u = me(req)
    const { session } = await sessionFor(ctx.db, u, req.params.id, true)
    await ctx.db.transaction(async (tx) => {
      const segment = await ownSegment(tx, u, session.id, req.params.segment)
      if (!segment.ended_at) await tx.update(live_recording_segments).set({ ended_at: new Date(), last_seen_at: new Date() }).where(eq(live_recording_segments.id, segment.id))
    })
    return { ok: true }
  })
}

export const partKey = (folder: string, position: number) => `${folder}/${String(position).padStart(5, "0")}.webm`

/**
 * Hands finished classes to the media worker. A class is finished when it ended, or when its time is well past and its
 * recorder has been silent for ten minutes (the teacher closed the browser instead of ending it), in which case it is ended here.
 */
export async function finishClassRecordings(ctx: AppContext) {
  const due = await ctx.db.execute(sql`select s.id from lms.live_sessions s join lms.live_recording_segments g on g.session_id=s.id and g.asset_id is null
    where s.status<>'Cancelled' group by s.id
    having bool_and(g.ended_at is not null or g.last_seen_at < now()-interval '3 minutes')
      and (s.status='Ended' or (s.ends_at < now()-interval '30 minutes' and max(g.last_seen_at) < now()-interval '10 minutes'))`)
  for (const row of due.rows as { id: string }[]) await ctx.db.transaction((tx) => finishClassRecording(tx, row.id))
  return due.rows.length
}

async function finishClassRecording(tx: Tx, sessionId: string) {
  const [session] = await tx.select().from(live_sessions).where(eq(live_sessions.id, sessionId)).for("update")
  const segments = await tx.select().from(live_recording_segments).where(and(eq(live_recording_segments.session_id, sessionId), isNull(live_recording_segments.asset_id))).orderBy(live_recording_segments.position).for("update")
  const recorded = segments.filter((s) => s.parts > 0)
  if (!recorded.length) {
    if (segments.length) await tx.delete(live_recording_segments).where(and(eq(live_recording_segments.session_id, sessionId), isNull(live_recording_segments.asset_id)))
    return
  }
  const [batch] = session.batch_id ? await tx.select().from(cohort_batches).where(eq(cohort_batches.id, session.batch_id)) : []
  const [owner] = await tx.select().from(users).where(eq(users.id, recorded[0].user_id))
  const last = new Date(Math.max(...recorded.map((s) => s.last_seen_at.getTime())))
  const ended = session.actual_end ?? last
  if (session.status !== "Ended") await tx.update(live_sessions).set({ status: "Ended", actual_end: ended, updated_at: new Date() }).where(eq(live_sessions.id, sessionId))

  const id = randomUUID()
  await tx.insert(media_assets).values({ id, session_id: sessionId, batch_id: session.batch_id, owner_id: owner.id, source_key: videoKey(batch?.name ?? MEETING_NAME, `${session.title}.webm`, id), state: "queued" })
  await tx.insert(processing_jobs).values({ id: randomUUID(), asset_id: id })
  await tx.update(live_recording_segments).set({ asset_id: id }).where(and(eq(live_recording_segments.session_id, sessionId), isNull(live_recording_segments.asset_id)))
  // Someone may have uploaded a recording by hand already; theirs stays and this one can replace it from the recordings page.
  const [existing] = await tx.select({ id: recordings.id }).from(recordings).where(eq(recordings.session_id, sessionId))
  if (!existing) {
    const release = new Date(ended.getTime() + (batch?.replay_delay_hours ?? 0) * 3600_000)
    const until = expiry(batch?.ends_at ?? session.ends_at, batch?.access_expiry_months ?? 12)
    await tx.insert(recordings).values({ id: randomUUID(), session_id: sessionId, batch_id: session.batch_id, asset_id: id, title: session.title, release_at: release,
      // A class held after its batch's access ended still gets saved; whoever reviews it sets the dates.
      expires_at: until > release ? until : new Date(release.getTime() + 24 * 3600_000) })
  }
  await tx.insert(audit_events).values({ actor_id: owner.id, actor_role: owner.role, action: "quantumlive.recording-saved", target: sessionId, outcome: `${recorded.length} part(s)` })
}
