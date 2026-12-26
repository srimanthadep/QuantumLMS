import { and, eq, sql } from "drizzle-orm"
import type { FastifyInstance } from "fastify"
import { z } from "zod"
import type { AppContext } from "../context.js"
import { isAdmin } from "../auth/access.js"
import { batch_teachers, cohort_batches, schedule_rules, session_attendance, users } from "../db/schema.js"
import { forbidden, notFound } from "../errors.js"
import { authenticate, me, parse } from "../http.js"
import { assertBatchAuthor, listSessions, sessionFor } from "./access.js"
import { occurrences, timezoneSchema } from "./calendar.js"
import { saveRule } from "./schedules.js"
import { addInvitees, changeSession, createMeeting, createSession, joinSession, listInvitees } from "./sessions.js"
import { quantumLiveRoutes, quantumLiveWebhook } from "./quantumlive.js"
import { closeRoom } from "./room.js"

export const sessionInput = z.object({ id: z.string().uuid().optional(), batch_id: z.string().min(1), title: z.string().trim().min(3).max(200), teacher_id: z.string().uuid().nullable().optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), local_start: z.string().regex(/^\d{2}:\d{2}$/), timezone: timezoneSchema, duration_minutes: z.number().int().min(1).max(720) })
const invitees = z.object({ batch_ids: z.array(z.string().min(1)).max(50).transform((v) => [...new Set(v)]).default([]), student_ids: z.array(z.string().uuid()).max(500).default([]) })
const meeting = invitees.extend({ title: z.string().trim().min(3).max(200), duration_minutes: z.number().int().min(5).max(720), timezone: timezoneSchema,
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), local_start: z.string().regex(/^\d{2}:\d{2}$/).optional() })
  .refine((v) => Boolean(v.date) === Boolean(v.local_start), "Choose both a date and a time")
const recurrence = z.object({ batch_id: z.string().min(1), title: z.string().trim().min(3).max(200), teacher_id: z.string().uuid().nullable().optional(),
  timezone: timezoneSchema, weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7), local_start: z.string().regex(/^\d{2}:\d{2}$/),
  duration_minutes: z.number().int().min(1).max(720), start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })

export async function liveModule(app: FastifyInstance, ctx: AppContext) {
  await quantumLiveWebhook(app, ctx)
  await app.register(async scope => {
    scope.addHook("preHandler", authenticate(ctx, ["Student","Teacher","Admin","Super Admin"]))
    scope.get("/sessions", async req => ({ sessions: await listSessions(ctx.db, me(req), parse(z.object({ id: z.string().optional(), batch_id: z.string().optional(), from: z.string().datetime({ offset: true }).optional(), to: z.string().datetime({ offset: true }).optional(), meetings: z.literal("true").transform(() => true).optional() }), req.query)), now: new Date().toISOString() }))
    scope.post<{ Params: { id: string } }>("/sessions/:id/join", async req => joinSession(ctx, me(req), req.params.id))
    await quantumLiveRoutes(scope, ctx)
    scope.post<{ Params: { id: string } }>("/sessions/:id/action", async req => {
      const input = parse(z.object({ action: z.enum(["start","end","cancel","reschedule","override"]), status: z.enum(["Scheduled","Live","Ended","Cancelled"]).optional(), reason: z.string().trim().max(1000).optional(), starts_at: z.string().datetime({ offset: true }).optional(), ends_at: z.string().datetime({ offset: true }).optional() }), req.body)
      const { session, approval } = await changeSession(ctx, me(req), req.params.id, input)
      if (["Ended", "Cancelled"].includes(session.status)) await closeRoom(ctx, session.id)
      return { id: session.id, status: session.status, starts_at: session.starts_at, ends_at: session.ends_at, actual_start: session.actual_start, actual_end: session.actual_end, approval }
    })
    scope.post("/sessions", async req => { const session = await createSession(ctx, me(req), parse(sessionInput, req.body)); return { id: session.id, starts_at: session.starts_at, ends_at: session.ends_at, status: session.status } })
    // Live classes page (administrators): a class for any batches and students, now or on any day.
    scope.post("/sessions/meetings", async req => { const { session, invited } = await createMeeting(ctx, me(req), parse(meeting, req.body)); return { id: session.id, starts_at: session.starts_at, invited } })
    scope.get<{ Params: { id: string } }>("/sessions/:id/invites", async req => ({ people: await listInvitees(ctx, me(req), req.params.id) }))
    scope.post<{ Params: { id: string } }>("/sessions/:id/invites", async req => addInvitees(ctx, me(req), req.params.id, parse(invitees, req.body)))
    scope.get<{ Params: { id: string } }>("/sessions/:id/attendance", async req => {
      const { session } = await sessionFor(ctx.db, me(req), req.params.id)
      const student = me(req).role === "Student"
      const rows = await ctx.db.select({ student_id: session_attendance.student_id, name: users.full_name, joined_at: session_attendance.joined_at, last_joined_at: session_attendance.last_joined_at, join_clicks: session_attendance.join_clicks })
        .from(session_attendance).innerJoin(users, eq(users.id, session_attendance.student_id)).where(and(eq(session_attendance.session_id, session.id), student ? eq(session_attendance.student_id, me(req).id) : undefined))
      // Minutes actually spent in the room, from the media server's own reports.
      const stays = await ctx.db.execute(sql`select user_id::text as user_id, count(*)::int as stays,
          coalesce(sum(extract(epoch from coalesce(left_at, now()) - joined_at)), 0)::int as present_seconds, max(left_at) as last_left_at, bool_or(left_at is null) as in_class
        from lms.live_presence where session_id=${session.id} group by user_id`)
      const byUser = new Map(stays.rows.map((r) => [String(r.user_id), r]))
      return { records: rows.map((r) => { const s = byUser.get(r.student_id); return { ...r, present_seconds: Number(s?.present_seconds ?? 0), stays: Number(s?.stays ?? 0), in_class: Boolean(s?.in_class) } }) }
    })
    scope.get("/live/batches", async req => {
      const u = me(req)
      if (!isAdmin(u) && u.role !== "Teacher") throw forbidden("Only authors can view scheduling options")
      const rows = await ctx.db.select({ id: cohort_batches.id, name: cohort_batches.name, course_id: cohort_batches.course_id, timezone: cohort_batches.timezone, starts_at: cohort_batches.starts_at, ends_at: cohort_batches.ends_at, lifecycle: cohort_batches.lifecycle })
        .from(cohort_batches).where(isAdmin(u) ? undefined : sql`exists(select 1 from lms.batch_teachers bt where bt.batch_id=${cohort_batches.id} and bt.teacher_id=${u.id}::uuid)`)
      return { batches: rows }
    })
    scope.get<{ Params: { id: string } }>("/live/batches/:id/settings", async req => {
      await assertBatchAuthor(ctx.db, me(req), req.params.id)
      const [batch] = await ctx.db.select().from(cohort_batches).where(eq(cohort_batches.id, req.params.id)); if (!batch) throw notFound()
      const teachers = await ctx.db.select({ id: users.id, name: users.full_name }).from(batch_teachers).innerJoin(users, eq(users.id, batch_teachers.teacher_id)).where(and(eq(batch_teachers.batch_id, batch.id), sql`${users.disabled_at} is null`))
      return { teachers, rules: await ctx.db.select().from(schedule_rules).where(eq(schedule_rules.batch_id, batch.id)) }
    })
    scope.post("/live/rules/preview", async req => {
      const input = parse(recurrence, req.body)
      await assertBatchAuthor(ctx.db, me(req), input.batch_id)
      const [batch] = await ctx.db.select().from(cohort_batches).where(eq(cohort_batches.id, input.batch_id)); if (!batch) throw notFound()
      const preview = occurrences(input, batch)
      return { occurrences: preview, future_count: preview.filter(o => o.starts_at > new Date()).length, clock_change_policy: "Nonexistent local times are rejected; repeated local times use the earlier instant." }
    })
    scope.post("/live/rules", async req => ({ rule: await saveRule(ctx, me(req), parse(recurrence.extend({ id: z.string().uuid(), expected_version: z.number().int().positive().optional(), apply_to: z.literal("future") }), req.body)) }))
  }, { prefix: "/api" })
}
