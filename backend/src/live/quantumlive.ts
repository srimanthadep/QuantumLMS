import type { FastifyInstance } from "fastify"
import { AccessToken, TrackSource, TrackType, WebhookReceiver } from "livekit-server-sdk"
import { and, eq, isNull } from "drizzle-orm"
import { z } from "zod"
import type { AppContext } from "../context.js"
import type { AuthUser } from "../auth/users.js"
import { audit_events, live_admissions, live_presence, live_sessions } from "../db/schema.js"
import { badRequest, conflict, unauthorized } from "../errors.js"
import { me, parse } from "../http.js"
import { sessionFor } from "./access.js"
import { classroomRoutes, mustWait } from "./classroom.js"
import { classRecordingRoutes, shouldRecord } from "./recording.js"
import { closeRoom, livekit, notConfigured, roomName } from "./room.js"
import { changeSession, joinSession } from "./sessions.js"

/**
 * QuantumLive: live classes streamed through the app's own LiveKit server (open source, self-hosted).
 * The API is the gatekeeper: it checks the same rules as any class (a confirmed place in the exact batch and the join
 * window for learners, an assignment for teachers) and only then signs a short-lived room pass. Teachers' passes carry
 * host rights; host actions that touch other people (mute, remove, end) go through the API too.
 */

/** Learners publish camera and microphone; screen sharing is the host's unless the host lets someone present. */
export const LEARNER_SOURCES = [TrackSource.CAMERA, TrackSource.MICROPHONE]
const HOST_SOURCES = [TrackSource.CAMERA, TrackSource.MICROPHONE, TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO]

export async function roomPass(ctx: AppContext, u: AuthUser, sessionId: string) {
  const lk = livekit(ctx)
  const host = u.role !== "Student"
  const { session, batch } = await sessionFor(ctx.db, u, sessionId, host)
  if (["Ended", "Cancelled"].includes(session.status)) throw conflict("This class has ended or was cancelled")
  const about = { id: session.id, title: session.title, starts_at: session.starts_at, ends_at: session.ends_at, timezone: session.timezone, batch_name: batch.name }
  // Waiting isn't attending, so nothing is recorded until the host lets them in.
  if (!host && await mustWait(ctx, u, session)) return { waiting: true as const, session: { ...about, status: session.status } }
  // Learners go through the normal join: lifecycle and join-window checks, and the attendance record.
  if (!host) await joinSession(ctx, u, sessionId)
  // The host walking in starts the class; if the clock doesn't allow it yet, it stays scheduled.
  let status = session.status
  if (host && status === "Scheduled") {
    try { status = (await changeSession(ctx, u, session.id, { action: "start" })).session.status } catch { /* opens before the start window */ }
  }
  const closes = session.ends_at.getTime() + batch.join_after_minutes * 60_000 + 30 * 60_000
  const ttl = Math.round(Math.min(8 * 3600, Math.max(3600, (closes - Date.now()) / 1000)))
  const token = new AccessToken(lk.key, lk.secret, {
    identity: u.id,
    name: u.full_name || u.email,
    ttl,
    metadata: JSON.stringify({ role: host ? "host" : "learner", avatar: u.avatar_url ?? null, appRole: u.role }),
  })
  // Learners can't change their own name, metadata or attributes: they show under their account name, can't pose as the
  // host or fake the REC badge, and raise their hand through the API. Hosts set the recording badge themselves.
  token.addGrant({
    room: roomName(session.id), roomJoin: true, canSubscribe: true, canPublishData: true, canUpdateOwnMetadata: host,
    canPublish: true, canPublishSources: host ? HOST_SOURCES : LEARNER_SOURCES, ...(host ? { roomAdmin: true } : {}),
  })
  await ctx.db.insert(audit_events).values({ actor_id: u.id, actor_role: u.role, action: "quantumlive.room-pass", target: session.id, outcome: host ? "host" : "learner" })
  return {
    url: lk.url,
    token: await token.toJwt(),
    room: roomName(session.id),
    role: host ? ("host" as const) : ("learner" as const),
    /** This browser should record the class from the moment they walk in. */
    record: await shouldRecord(ctx, u, session),
    session: { ...about, status },
  }
}

const moderation = z.discriminatedUnion("action", [
  z.object({ action: z.literal("mute"), identity: z.string().min(1).max(100), trackSid: z.string().min(1).max(100) }),
  z.object({ action: z.literal("remove"), identity: z.string().min(1).max(100) }),
  z.object({ action: z.literal("present"), identity: z.string().min(1).max(100), allow: z.boolean() }),
  z.object({ action: z.literal("lower_hand"), identity: z.string().min(1).max(100) }),
  z.object({ action: z.literal("mute_all") }),
  z.object({ action: z.literal("end") }),
])

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Verified attendance. The LiveKit server reports who actually entered and left each room, signed with the API key, so
 * QuantumLive attendance is time spent in class rather than join clicks. Repeated deliveries of the same event are harmless.
 */
export async function quantumLiveWebhook(app: FastifyInstance, ctx: AppContext) {
  await app.register(async (scope) => {
    scope.addContentTypeParser(["application/webhook+json", "application/json"], { parseAs: "string" }, (_req, body, done) => done(null, body))
    scope.post("/api/quantumlive/webhook", { bodyLimit: 64 * 1024, config: { rateLimit: false } }, async (req) => {
      const { LIVEKIT_API_KEY: key, LIVEKIT_API_SECRET: secret } = ctx.config
      if (!key || !secret) throw notConfigured()
      let event
      try {
        event = await new WebhookReceiver(key, secret).receive(String(req.body), req.headers.authorization)
      } catch {
        throw unauthorized("Invalid webhook signature")
      }
      const sessionId = /^qlive-(.+)$/.exec(event.room?.name ?? "")?.[1]
      if (!sessionId || !UUID.test(sessionId)) return { ok: true }
      const [session] = await ctx.db.select({ id: live_sessions.id }).from(live_sessions).where(eq(live_sessions.id, sessionId))
      if (!session) return { ok: true }
      const identity = event.participant?.identity ?? ""
      const now = new Date()
      if (event.event === "participant_joined" && UUID.test(identity)) {
        const ms = Number(event.participant?.joinedAtMs || 0) || Number(event.participant?.joinedAt || 0) * 1000 || now.getTime()
        await ctx.db.insert(live_presence).values({ session_id: sessionId, user_id: identity, joined_at: new Date(ms) }).onConflictDoNothing()
      } else if (event.event === "participant_left" && UUID.test(identity)) {
        await ctx.db.update(live_presence).set({ left_at: now }).where(and(eq(live_presence.session_id, sessionId), eq(live_presence.user_id, identity), isNull(live_presence.left_at)))
      } else if (event.event === "room_finished") {
        await ctx.db.update(live_presence).set({ left_at: now }).where(and(eq(live_presence.session_id, sessionId), isNull(live_presence.left_at)))
      }
      return { ok: true }
    })
  })
}

/** Registered inside the live module's authenticated scope. */
export async function quantumLiveRoutes(scope: FastifyInstance, ctx: AppContext) {
  scope.get("/quantumlive/status", async () => ({ enabled: Boolean(ctx.config.LIVEKIT_URL && ctx.config.LIVEKIT_API_KEY && ctx.config.LIVEKIT_API_SECRET) }))

  scope.post<{ Params: { id: string } }>("/sessions/:id/live-room", async (req) => roomPass(ctx, me(req), req.params.id))

  await classroomRoutes(scope, ctx)
  await classRecordingRoutes(scope, ctx)

  // Raising or lowering your own hand (learners can't set their own attributes).
  scope.post<{ Params: { id: string } }>("/sessions/:id/live-room/hand", async (req) => {
    const u = me(req)
    const { raised } = parse(z.object({ raised: z.boolean() }), req.body)
    const { session } = await sessionFor(ctx.db, u, req.params.id, u.role !== "Student")
    try {
      await livekit(ctx).rooms.updateParticipant(roomName(session.id), u.id, { attributes: { hand: raised ? String(Date.now()) : "" } })
    } catch {
      throw badRequest("Join the class first.")
    }
    return { ok: true }
  })

  scope.post<{ Params: { id: string } }>("/sessions/:id/live-room/moderate", async (req) => {
    const u = me(req)
    const input = parse(moderation, req.body)
    const { session } = await sessionFor(ctx.db, u, req.params.id, true) // assigned teacher or admin only
    const lk = livekit(ctx)
    const room = roomName(session.id)
    const quiet = async (work: Promise<unknown>) => { try { await work } catch { throw badRequest("That person has already left the class.") } }
    if (input.action === "mute") await quiet(lk.rooms.mutePublishedTrack(room, input.identity, input.trackSid, true))
    else if (input.action === "remove") {
      // With the waiting room on, someone removed has to ask to come back in.
      if (UUID.test(input.identity)) await ctx.db.update(live_admissions).set({ state: "waiting", asked_at: new Date(0) }).where(and(eq(live_admissions.session_id, session.id), eq(live_admissions.user_id, input.identity)))
      await quiet(lk.rooms.removeParticipant(room, input.identity))
    } else if (input.action === "mute_all") {
      const people = await lk.rooms.listParticipants(room).catch(() => [])
      const mics = people.filter((p) => p.identity !== u.id && !p.permission?.canUpdateMetadata).flatMap((p) => p.tracks.filter((t) => t.type === TrackType.AUDIO && t.source === TrackSource.MICROPHONE && !t.muted).map((t) => [p.identity, t.sid] as const))
      await Promise.allSettled(mics.map(([who, sid]) => lk.rooms.mutePublishedTrack(room, who, sid, true)))
    }
    else if (input.action === "lower_hand") await quiet(lk.rooms.updateParticipant(room, input.identity, { attributes: { hand: "" } }))
    else if (input.action === "present") {
      await quiet(lk.rooms.updateParticipant(room, input.identity, { permission: {
        canSubscribe: true, canPublish: true, canPublishData: true, canUpdateMetadata: false,
        canPublishSources: input.allow ? HOST_SOURCES : LEARNER_SOURCES,
      } }))
    } else {
      // The class is marked ended first (so the host's recording can be saved the moment they're disconnected), then everyone leaves.
      if (session.status === "Live") await changeSession(ctx, u, session.id, { action: "end" }).catch(() => {})
      await closeRoom(ctx, session.id)
    }
    await ctx.db.insert(audit_events).values({ actor_id: u.id, actor_role: u.role, action: `quantumlive.${input.action}`, target: session.id, outcome: "identity" in input ? input.identity : "room" })
    return { ok: true }
  })
}
