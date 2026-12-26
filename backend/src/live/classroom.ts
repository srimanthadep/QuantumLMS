import type { FastifyInstance } from "fastify"
import { and, asc, count, desc, eq, gt, isNull, or, sql } from "drizzle-orm"
import { z } from "zod"
import type { AppContext } from "../context.js"
import type { AuthUser } from "../auth/users.js"
import { isAdmin } from "../auth/access.js"
import { audit_events, live_admissions, live_messages, live_poll_votes, live_polls, live_sessions, live_strokes, session_attendance, users } from "../db/schema.js"
import { badRequest, conflict, forbidden, notFound } from "../errors.js"
import { me, parse } from "../http.js"
import { allowedContentType, objectKey } from "../storage/storage.js"
import { beginUpload, verifyUpload } from "../storage/uploads.js"
import { sessionFor } from "./access.js"
import { broadcast } from "./room.js"

/** What happens inside a class besides audio and video: chat with documents and code, polls, the whiteboard and the waiting room. */

type Params = { Params: { id: string } }
type Session = typeof live_sessions.$inferSelect

/** The class, for someone who may be in it right now. Learners still in the waiting room are not. */
async function inClass(ctx: AppContext, u: AuthUser, id: string, hostOnly = false): Promise<{ session: Session; host: boolean }> {
  const host = u.role !== "Student"
  const { session } = await sessionFor(ctx.db, u, id, hostOnly || host)
  if (["Ended", "Cancelled"].includes(session.status)) throw conflict("This class has ended or was cancelled")
  if (!host && session.waiting_room && await admission(ctx, session.id, u.id) !== "admitted") throw forbidden("Wait for the host to let you in")
  return { session, host }
}
async function admission(ctx: AppContext, sessionId: string, userId: string) {
  const [row] = await ctx.db.select({ state: live_admissions.state }).from(live_admissions).where(and(eq(live_admissions.session_id, sessionId), eq(live_admissions.user_id, userId)))
  return row?.state
}

/** True when a learner must wait. Asking again keeps them on the host's list; a refusal is told once, after which they may ask again. */
export async function mustWait(ctx: AppContext, u: AuthUser, session: Session) {
  if (!session.waiting_room) return false
  const state = await admission(ctx, session.id, u.id)
  if (state === "admitted") return false
  if (state === "denied") {
    await ctx.db.delete(live_admissions).where(and(eq(live_admissions.session_id, session.id), eq(live_admissions.user_id, u.id)))
    throw forbidden("The host didn't let you in.")
  }
  await ctx.db.insert(live_admissions).values({ session_id: session.id, user_id: u.id }).onConflictDoUpdate({ target: [live_admissions.session_id, live_admissions.user_id], set: { asked_at: new Date() } })
  return true
}

/** People still asking to come in: a browser that waits asks again every few seconds. */
const waiting = (ctx: AppContext, sessionId: string) => ctx.db.select({ id: users.id, name: users.full_name, avatar_url: users.avatar_url }).from(live_admissions)
  .innerJoin(users, eq(users.id, live_admissions.user_id))
  .where(and(eq(live_admissions.session_id, sessionId), eq(live_admissions.state, "waiting"), gt(live_admissions.asked_at, new Date(Date.now() - 20_000)))).orderBy(live_admissions.asked_at)

async function maySendFiles(ctx: AppContext, u: AuthUser) {
  if (isAdmin(u)) return true
  if (u.role !== "Teacher") return false
  const [row] = await ctx.db.select({ allowed: users.can_share_files }).from(users).where(eq(users.id, u.id))
  return Boolean(row?.allowed)
}
async function assertMaySendFiles(ctx: AppContext, u: AuthUser) {
  if (!(await maySendFiles(ctx, u))) throw forbidden(u.role === "Teacher" ? "An administrator hasn't allowed you to share documents in class yet." : "Only teachers can share documents.")
}

type Message = typeof live_messages.$inferSelect
/** What browsers get. Never the storage key; code is loaded when someone opens it, so a chat update always fits one packet. */
const messageOut = (m: Message, from: string, to: string | null) => ({
  id: m.id, at: m.created_at, kind: m.kind, body: m.body, from: { id: m.user_id, name: from }, to: m.to_user_id ? { id: m.to_user_id, name: to ?? "" } : null,
  ...(m.file ? { size: m.file.size } : {}), ...(m.code ? { lines: m.code.source.split("\n").length } : {}),
})
const visibleTo = (userId: string) => or(isNull(live_messages.to_user_id), eq(live_messages.to_user_id, userId), eq(live_messages.user_id, userId))

async function pollsFor(ctx: AppContext, sessionId: string, userId: string) {
  const polls = await ctx.db.select().from(live_polls).where(eq(live_polls.session_id, sessionId)).orderBy(asc(live_polls.created_at))
  const votes = await ctx.db.select({ poll: live_poll_votes.poll_id, choice: live_poll_votes.choice, n: count(), mine: sql<boolean>`bool_or(${live_poll_votes.user_id}=${userId}::uuid)` }).from(live_poll_votes)
    .innerJoin(live_polls, eq(live_polls.id, live_poll_votes.poll_id)).where(eq(live_polls.session_id, sessionId)).groupBy(live_poll_votes.poll_id, live_poll_votes.choice)
  return polls.map((p) => {
    const own = votes.filter((v) => v.poll === p.id)
    return { id: p.id, question: p.question, options: p.options, closed: Boolean(p.closed_at), counts: p.options.map((_, i) => own.find((v) => v.choice === i)?.n ?? 0), mine: own.find((v) => v.mine)?.choice ?? null }
  })
}
async function sharePoll(ctx: AppContext, sessionId: string, pollId: string) {
  const poll = (await pollsFor(ctx, sessionId, "00000000-0000-0000-0000-000000000000")).find((p) => p.id === pollId)!
  // `mine` belongs to whoever reads it; each browser keeps its own.
  await broadcast(ctx, sessionId, { type: "poll", poll: { ...poll, mine: undefined } })
}

const target = z.string().uuid().optional()
const newMessage = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("text"), body: z.string().trim().min(1).max(2000), to: target }),
  z.object({ kind: z.literal("code"), body: z.string().trim().min(1).max(120), code: z.string().min(1).max(20_000).refine((v) => v.trim(), "Write some code first"), output: z.string().max(4000).default(""), to: target }),
  z.object({ kind: z.literal("file"), body: z.string().trim().min(1).max(200), key: z.string().min(1).max(400), to: target }),
])
const stroke = z.object({ id: z.string().uuid(), color: z.string().regex(/^#[0-9a-f]{6}$/i), width: z.number().int().min(1).max(60),
  points: z.array(z.number().int().min(0).max(10_000)).min(2).max(1200).refine((p) => p.length % 2 === 0, "Points come in pairs") })
const often = { config: { rateLimit: { max: 90, timeWindow: "1 minute" } } }
const MAX_STROKES = 3000

export async function classroomRoutes(scope: FastifyInstance, ctx: AppContext) {
  const db = ctx.db

  /** Everything already said and drawn, for someone who has just come in or lost their connection. */
  scope.get<Params>("/sessions/:id/live-room/state", async (req) => {
    const u = me(req)
    const { session, host } = await inClass(ctx, u, req.params.id)
    const sender = users, rows = await db.select({ m: live_messages, from: sender.full_name, to: sql<string | null>`(select full_name from lms.users r where r.id=${live_messages.to_user_id})` }).from(live_messages)
      .innerJoin(sender, eq(sender.id, live_messages.user_id)).where(and(eq(live_messages.session_id, session.id), visibleTo(u.id))).orderBy(desc(live_messages.created_at)).limit(500)
    return {
      messages: rows.reverse().map((r) => messageOut(r.m, r.from, r.to)),
      polls: await pollsFor(ctx, session.id, u.id),
      board: session.board,
      strokes: session.board === "off" ? [] : await db.select({ id: live_strokes.id, by: live_strokes.user_id, color: live_strokes.color, width: live_strokes.width, points: live_strokes.points }).from(live_strokes).where(eq(live_strokes.session_id, session.id)).orderBy(live_strokes.created_at),
      waiting_room: session.waiting_room,
      can_share_files: host && await maySendFiles(ctx, u),
    }
  })

  // ── Chat ──
  scope.post<Params>("/sessions/:id/live-room/files", often, async (req) => {
    const u = me(req)
    const { session } = await inClass(ctx, u, req.params.id)
    await assertMaySendFiles(ctx, u)
    const b = parse(z.object({ filename: z.string().trim().min(1).max(200), content_type: z.string().max(200), bytes: z.number().int().positive() }), req.body)
    // Any document may be shared. A type that isn't known to be safe to show in a browser is stored as a plain download.
    const type = allowedContentType("class-files", b.content_type) ?? "application/octet-stream"
    return { upload: await beginUpload(ctx, u.id, { key: objectKey("class-files", u.id, session.id, b.filename), bucket: "class-files", type, size: b.bytes }) }
  })
  scope.post<Params>("/sessions/:id/live-room/messages", often, async (req) => {
    const u = me(req)
    const b = parse(newMessage, req.body)
    const { session, host } = await inClass(ctx, u, req.params.id)
    let to: string | null = null
    if (b.to && b.to !== u.id) {
      const [person] = await db.select().from(users).where(eq(users.id, b.to))
      if (!person) throw notFound("That person isn't in this class")
      // Learners write privately to hosts only, hosts to anyone; either way only to people of this class.
      if (!host && person.role === "Student") throw forbidden("You can only message the host privately")
      await sessionFor(db, person as unknown as AuthUser, session.id, person.role !== "Student").catch(() => { throw notFound("That person isn't in this class") })
      to = person.full_name
    }
    let file: Message["file"] = null
    if (b.kind === "file") {
      await assertMaySendFiles(ctx, u)
      if (b.key.split("/")[2] !== session.id) throw forbidden("This upload belongs to another class.")
      await verifyUpload(ctx, u.id, b.key, "class-files")
      file = { key: b.key, size: (await ctx.storage.head(b.key))!.size }
    }
    const [saved] = await db.insert(live_messages).values({ session_id: session.id, user_id: u.id, to_user_id: to === null ? null : b.to, kind: b.kind, body: b.body, file,
      code: b.kind === "code" ? { source: b.code, output: b.output } : null }).returning()
    const message = messageOut(saved, u.full_name, to)
    await broadcast(ctx, session.id, { type: "message", message }, saved.to_user_id ? [saved.to_user_id, u.id] : [])
    return { message }
  })
  /** One message's code, or a short-lived link to its document. */
  scope.get<{ Params: { id: string; message: string } }>("/sessions/:id/live-room/messages/:message", async (req) => {
    const u = me(req)
    const { session } = await inClass(ctx, u, req.params.id)
    const [m] = await db.select().from(live_messages).where(and(eq(live_messages.id, parse(z.string().uuid(), req.params.message)), eq(live_messages.session_id, session.id), visibleTo(u.id)))
    if (!m) throw notFound("Message not found")
    return { code: m.code, url: m.file ? await ctx.storage.createDownloadUrl(m.file.key, { filename: m.body }) : null }
  })

  // ── Polls ──
  scope.post<Params>("/sessions/:id/live-room/polls", async (req) => {
    const u = me(req)
    const { session } = await inClass(ctx, u, req.params.id, true)
    const b = parse(z.object({ question: z.string().trim().min(3).max(300), options: z.array(z.string().trim().min(1).max(120)).min(2).max(8) }), req.body)
    const [poll] = await db.insert(live_polls).values({ session_id: session.id, user_id: u.id, ...b }).returning()
    await sharePoll(ctx, session.id, poll.id)
    return { id: poll.id }
  })
  scope.post<{ Params: { id: string; poll: string } }>("/sessions/:id/live-room/polls/:poll/vote", async (req) => {
    const u = me(req)
    const { session } = await inClass(ctx, u, req.params.id)
    const { choice } = parse(z.object({ choice: z.number().int().min(0) }), req.body)
    await db.transaction(async (tx) => {
      const [poll] = await tx.select().from(live_polls).where(and(eq(live_polls.id, parse(z.string().uuid(), req.params.poll)), eq(live_polls.session_id, session.id))).for("share")
      if (!poll) throw notFound("Poll not found")
      if (poll.closed_at) throw conflict("This poll is closed")
      if (choice >= poll.options.length) throw badRequest("Choose one of the answers")
      await tx.insert(live_poll_votes).values({ poll_id: poll.id, user_id: u.id, choice }).onConflictDoUpdate({ target: [live_poll_votes.poll_id, live_poll_votes.user_id], set: { choice } })
    })
    await sharePoll(ctx, session.id, req.params.poll)
    return { ok: true }
  })
  scope.post<{ Params: { id: string; poll: string } }>("/sessions/:id/live-room/polls/:poll/close", async (req) => {
    const { session } = await inClass(ctx, me(req), req.params.id, true)
    const [poll] = await db.update(live_polls).set({ closed_at: new Date() }).where(and(eq(live_polls.id, parse(z.string().uuid(), req.params.poll)), eq(live_polls.session_id, session.id))).returning()
    if (!poll) throw notFound("Poll not found")
    await sharePoll(ctx, session.id, poll.id)
    return { ok: true }
  })

  // ── Whiteboard ──
  scope.post<Params>("/sessions/:id/live-room/strokes", { config: { rateLimit: { max: 300, timeWindow: "1 minute" } } }, async (req) => {
    const u = me(req)
    const { session, host } = await inClass(ctx, u, req.params.id)
    const b = parse(stroke, req.body)
    if (session.board === "off" || (session.board === "hosts" && !host)) throw forbidden("The whiteboard isn't open for you to draw on")
    const [{ n }] = await db.select({ n: count() }).from(live_strokes).where(eq(live_strokes.session_id, session.id))
    if (n >= MAX_STROKES) throw conflict("The whiteboard is full. Clear it to keep drawing.")
    await db.insert(live_strokes).values({ ...b, session_id: session.id, user_id: u.id }).onConflictDoNothing()
    await broadcast(ctx, session.id, { type: "stroke", stroke: { ...b, by: u.id } })
    return { ok: true }
  })
  /** Takes back your own latest stroke; a host can wipe the whole board. */
  scope.delete<Params>("/sessions/:id/live-room/strokes", async (req) => {
    const u = me(req)
    const { all } = parse(z.object({ all: z.literal("true").optional() }), req.query)
    const { session } = await inClass(ctx, u, req.params.id, Boolean(all))
    if (all) {
      await db.delete(live_strokes).where(eq(live_strokes.session_id, session.id))
      await broadcast(ctx, session.id, { type: "board_clear" })
      return { ok: true }
    }
    const [last] = await db.select({ id: live_strokes.id }).from(live_strokes).where(and(eq(live_strokes.session_id, session.id), eq(live_strokes.user_id, u.id))).orderBy(desc(live_strokes.created_at)).limit(1)
    if (last) {
      await db.delete(live_strokes).where(eq(live_strokes.id, last.id))
      await broadcast(ctx, session.id, { type: "stroke_removed", id: last.id })
    }
    return { ok: true }
  })

  // ── Host settings and the waiting room ──
  scope.patch<Params>("/sessions/:id/live-room", async (req) => {
    const u = me(req)
    const { session } = await inClass(ctx, u, req.params.id, true)
    const b = parse(z.object({ waiting_room: z.boolean().optional(), board: z.enum(["off", "hosts", "everyone"]).optional() }).refine((v) => Object.values(v).some((x) => x !== undefined), "Nothing to change"), req.body)
    await db.transaction(async (tx) => {
      // Whoever has been in the class already doesn't have to wait outside it.
      if (b.waiting_room && !session.waiting_room) {
        await tx.execute(sql`insert into lms.live_admissions (session_id,user_id,state) select session_id,student_id,'admitted' from ${session_attendance} where session_id=${session.id}
          on conflict (session_id,user_id) do update set state='admitted'`)
      }
      await tx.update(live_sessions).set({ ...b, updated_at: new Date() }).where(eq(live_sessions.id, session.id))
      await tx.insert(audit_events).values({ actor_id: u.id, actor_role: u.role, action: "quantumlive.settings", target: session.id, outcome: JSON.stringify(b) })
    })
    await broadcast(ctx, session.id, { type: "settings", ...b })
    return { ok: true }
  })
  scope.get<Params>("/sessions/:id/live-room/waiting", async (req) => {
    const { session } = await inClass(ctx, me(req), req.params.id, true)
    return { waiting: await waiting(ctx, session.id) }
  })
  scope.post<Params>("/sessions/:id/live-room/waiting", async (req) => {
    const { session } = await inClass(ctx, me(req), req.params.id, true)
    const b = parse(z.object({ admit: z.boolean(), user_id: z.string().uuid().optional() }).refine((v) => v.admit || v.user_id, "Choose who to turn away"), req.body)
    await db.update(live_admissions).set({ state: b.admit ? "admitted" : "denied" })
      .where(and(eq(live_admissions.session_id, session.id), eq(live_admissions.state, "waiting"), b.user_id ? eq(live_admissions.user_id, b.user_id) : undefined))
    return { waiting: await waiting(ctx, session.id) }
  })
}
