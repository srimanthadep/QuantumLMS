import { randomUUID } from "node:crypto"
import { eq, inArray, sql } from "drizzle-orm"
import type { AppContext } from "../context.js"
import type { AuthUser } from "../auth/users.js"
import { closeRescheduleRequests, openRescheduleRequest } from "../approvals/requests.js"
import { isAdmin } from "../auth/access.js"
import type { Tx } from "../db/client.js"
import { audit_events, cohort_batches, live_sessions, schedule_exceptions, session_attendance, session_invites, users } from "../db/schema.js"
import { badRequest, conflict, forbidden, notFound } from "../errors.js"
import { lockBatch } from "../learning/admission.js"
import { transitionBatch } from "../learning/lifecycle.js"
import { assertBatchAuthor, sessionFor } from "./access.js"
import { localInstant } from "./calendar.js"
import { fmtLocal } from "../lib/time.js"
import { notifyInvited } from "../reliability/notifications.js"
import { chooseTeacher, notifyBatch } from "./schedules.js"

export interface SessionInput {
  id?: string; batch_id: string; title: string; teacher_id?: string | null; date: string; local_start: string; timezone: string; duration_minutes: number
}
const insideBatch = (batch: typeof cohort_batches.$inferSelect, start: Date, end: Date) => Boolean(batch.starts_at && batch.ends_at && start >= batch.starts_at && end <= batch.ends_at)

export interface Invitees { batch_ids: string[]; student_ids: string[] }
/** Adds everyone in the batches (confirmed learners and teachers) and the chosen students. The email sweep writes to whoever is new. */
async function invite(tx: Tx, session: string, { batch_ids, student_ids }: Invitees) {
  if (batch_ids.length !== (await tx.select({ id: cohort_batches.id }).from(cohort_batches).where(inArray(cohort_batches.id, batch_ids))).length) throw notFound("Batch not found")
  const batches = sql`(select jsonb_array_elements_text(${JSON.stringify(batch_ids)}::jsonb))`
  const added = await tx.execute(sql`insert into lms.session_invites (session_id,user_id)
    select ${session},u.id from lms.users u where u.disabled_at is null and (
      (u.role='Student' and u.id in (select jsonb_array_elements_text(${JSON.stringify(student_ids)}::jsonb)::uuid))
      or u.id in (select student_id from lms.batch_registrations where state='confirmed' and batch_id in ${batches})
      or u.id in (select teacher_id from lms.batch_teachers where batch_id in ${batches}))
    on conflict do nothing`)
  return added.rowCount ?? 0
}

export interface MeetingInput extends Invitees { title: string; duration_minutes: number; timezone: string; /** Leave out to start right away. */ date?: string; local_start?: string }
/** A class for any mix of batches and students, on any day, set up by an administrator. */
export async function createMeeting(ctx: AppContext, actor: AuthUser, input: MeetingInput) {
  if (!isAdmin(actor)) throw forbidden("Only an administrator can set up a live class")
  const start = input.date && input.local_start ? localInstant(input.date, input.local_start, input.timezone).instant : new Date()
  if (input.date && start < new Date()) throw badRequest("Choose a future date and time")
  return ctx.db.transaction(async tx => {
    const id = randomUUID()
    const [session] = await tx.insert(live_sessions).values({ id, occurrence_key: `meeting:${id}`, title: input.title, starts_at: start, ends_at: new Date(start.getTime()+input.duration_minutes*60000),
      local_date: input.date, timezone: input.timezone }).returning()
    const invited = await invite(tx, id, input)
    if (!invited) throw badRequest("Nobody to invite: choose a batch with learners, or students")
    await notifyInvited(tx, id, "Live class", input.date ? `${session.title} is scheduled for ${fmtLocal(start, input.timezone)}.` : `${session.title} is starting now.`)
    await tx.insert(audit_events).values({ actor_id: actor.id, actor_role: actor.role, action: "session.meeting-created", target: id, outcome: `${invited} invited` })
    return { session, invited }
  })
}

export async function addInvitees(ctx: AppContext, actor: AuthUser, id: string, people: Invitees) {
  if (!isAdmin(actor)) throw forbidden("Only an administrator can invite people")
  return ctx.db.transaction(async tx => {
    const { session } = await lockedSession(tx, actor, id)
    if (session.batch_id) throw badRequest("Add learners to the batch instead")
    if (!["Scheduled","Live"].includes(session.status)) throw conflict("This class has ended or was cancelled")
    return { added: await invite(tx, id, people) }
  })
}

/** Who is invited to a class without a batch. */
export async function listInvitees(ctx: AppContext, actor: AuthUser, id: string) {
  const { session } = await sessionFor(ctx.db, actor, id, true)
  return ctx.db.select({ id: users.id, name: users.full_name, email: users.email, role: users.role }).from(session_invites)
    .innerJoin(users, eq(users.id, session_invites.user_id)).where(eq(session_invites.session_id, session.id)).orderBy(users.full_name)
}

export async function createSession(ctx: AppContext, actor: AuthUser, input: SessionInput) {
  return ctx.db.transaction(async tx => {
    const batch = await lockBatch(tx, input.batch_id)
    await assertBatchAuthor(tx, actor, batch.id)
    if (["Completed","Cancelled"].includes(batch.lifecycle)) throw conflict("This batch is closed")
    if (input.id && (await tx.select().from(live_sessions).where(eq(live_sessions.id, input.id))).length) throw conflict("This session already exists. Refresh the schedule.")
    const start = localInstant(input.date, input.local_start, input.timezone).instant, end = new Date(start.getTime()+input.duration_minutes*60000)
    if (start < new Date()) throw badRequest("Choose a future date and time")
    // Administrators can add a class on any day, also outside the batch's dates.
    if (!isAdmin(actor) && !insideBatch(batch, start, end)) throw badRequest("Choose a future date and time within this batch's configured bounds")
    const teacher = await chooseTeacher(tx, actor, batch.id, input.teacher_id)
    const id = input.id ?? randomUUID()
    const [session] = await tx.insert(live_sessions).values({ id, occurrence_key: `manual:${id}`, batch_id: batch.id, title: input.title, teacher_id: teacher,
      starts_at: start, ends_at: end, local_date: input.date, timezone: input.timezone }).returning()
    await notifyBatch(tx, batch.id, "Class scheduled", `${session.title} is scheduled for ${fmtLocal(start, input.timezone)}.`)
    await tx.insert(audit_events).values({ actor_id: actor.id, actor_role: actor.role, action: "session.scheduled", target: id, outcome: "success" })
    return session
  })
}

export async function lockedSession(tx: Tx, actor: AuthUser, id: string) {
  const [hint] = await tx.select().from(live_sessions).where(eq(live_sessions.id, id))
  if (!hint) throw notFound("Session not found")
  if (hint.batch_id) await lockBatch(tx, hint.batch_id)
  const authorized = await sessionFor(tx, actor, id, true)
  const [session] = await tx.select().from(live_sessions).where(eq(live_sessions.id, id)).for("update")
  return { session, batch: authorized.batch }
}
export interface SessionChange { action: "start" | "end" | "cancel" | "reschedule" | "override"; status?: string; reason?: string; starts_at?: string; ends_at?: string }

/** The new class time, checked: in the future, at most twelve hours long and, for teachers, inside the batch dates. */
function newTimes(actor: AuthUser, batch: typeof cohort_batches.$inferSelect, input: SessionChange, now: Date) {
  const start = new Date(input.starts_at ?? ""), end = new Date(input.ends_at ?? "")
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || start<=now || end<=start || end.getTime()-start.getTime()>720*60000) throw badRequest("Choose a future time, lasting no more than twelve hours")
  if (!isAdmin(actor) && !insideBatch(batch, start, end)) throw badRequest("Choose a future session within the batch bounds")
  return { start, end }
}
function assertMovable(session: typeof live_sessions.$inferSelect, input: SessionChange, now: Date) {
  if (!input.reason?.trim()) throw badRequest("Explain the schedule change")
  if (session.status !== "Scheduled" || session.starts_at <= now) throw conflict("Only future scheduled sessions can be cancelled or rescheduled")
}

/** A teacher's reschedule waits for an administrator and leaves the class as it is; every other change applies at once. */
export async function changeSession(ctx: AppContext, actor: AuthUser, id: string, input: SessionChange) {
  return ctx.db.transaction(async tx => {
    if (input.action !== "reschedule" || isAdmin(actor)) return { session: await applySessionChange(tx, actor, id, input), approval: null }
    const { session, batch } = await lockedSession(tx, actor, id)
    if (!session.batch_id) throw forbidden("Only an administrator can change this class")
    const now = new Date()
    assertMovable(session, input, now)
    const { start, end } = newTimes(actor, batch, input, now)
    if (start.getTime() === session.starts_at.getTime() && end.getTime() === session.ends_at.getTime()) throw badRequest("Choose a different time from the current one")
    return { session, approval: await openRescheduleRequest(tx, actor, session, batch, start, end, input.reason!) }
  })
}

export async function applySessionChange(tx: Tx, actor: AuthUser, id: string, input: SessionChange, decisionNote = "") {
  const { session, batch } = await lockedSession(tx, actor, id)
  if (!session.batch_id && !isAdmin(actor) && !["start","end"].includes(input.action)) throw forbidden("Only an administrator can change this class")
  const now = new Date()
  let patch: Partial<typeof live_sessions.$inferInsert> = { updated_at: now }
  if (input.action === "start") {
    if (session.status === "Live") return session
    if (session.status !== "Scheduled") throw conflict("Only a scheduled session can start")
    if (now.getTime() < session.starts_at.getTime()-batch.join_before_minutes*60000 || now > session.ends_at) throw conflict("This session is outside its start window")
    if (batch.lifecycle !== "Running") {
      if (batch.lifecycle !== "Scheduled") throw conflict("Prepare and schedule the batch before starting its first class")
      await transitionBatch(tx, actor, batch.id, "Running")
    }
    patch = { ...patch, status: "Live", actual_start: now }
  } else if (input.action === "end") {
    if (session.status === "Ended") return session
    if (session.status !== "Live") throw conflict("Only a live session can end")
    patch = { ...patch, status: "Ended", actual_end: now }
  } else if (input.action === "override") {
    if (!isAdmin(actor)) throw forbidden("Only an administrator can override session status")
    if (!input.reason?.trim() || !["Scheduled","Live","Ended","Cancelled"].includes(input.status ?? "")) throw badRequest("Provide the new status and an explanation")
    patch.status = input.status
    if (input.status === "Live") {
      if (batch.lifecycle !== "Running") {
        if (batch.lifecycle !== "Scheduled") throw conflict("Prepare and schedule the batch before starting its first class")
        await transitionBatch(tx, actor, batch.id, "Running")
      }
      patch.actual_start = session.actual_start ?? now
    }
    if (input.status === "Ended") patch.actual_end = session.actual_end ?? now
    const exception = { rule_id: session.schedule_rule_id, session_id: session.id, action: "override", reason: input.reason, actor_id: actor.id }
    await tx.insert(schedule_exceptions).values({ occurrence_key: session.occurrence_key, ...exception }).onConflictDoUpdate({ target: schedule_exceptions.occurrence_key, set: exception })
  } else {
    assertMovable(session, input, now)
    if (input.action === "reschedule") {
      const { start, end } = newTimes(actor, batch, input, now)
      patch = { ...patch, starts_at: start, ends_at: end }
    } else patch.status = "Cancelled"
    const exception = { rule_id: session.schedule_rule_id, session_id: session.id, action: input.action, reason: input.reason!, actor_id: actor.id,
      starts_at: patch.starts_at as Date | undefined, ends_at: patch.ends_at as Date | undefined }
    await tx.insert(schedule_exceptions).values({ occurrence_key: session.occurrence_key, ...exception }).onConflictDoUpdate({ target: schedule_exceptions.occurrence_key, set: exception })
  }
  const [updated] = await tx.update(live_sessions).set(patch).where(eq(live_sessions.id, id)).returning()
  await closeRescheduleRequests(tx, actor, updated, decisionNote, input.action === "reschedule" ? { starts: updated.starts_at, ends: updated.ends_at } : undefined)
  await tx.insert(audit_events).values({ actor_id: actor.id, actor_role: actor.role, action: `session.${input.action}`, target: id, outcome: input.reason ? input.reason.slice(0,1000) : "success" })
  const title = `Class ${input.action === "start" ? "started" : input.action === "end" ? "ended" : "updated"}`, message = `${session.title}: ${input.reason ?? updated.status}.`
  if (session.batch_id) await notifyBatch(tx, batch.id, title, message)
  else await notifyInvited(tx, id, title, message)
  return updated
}

export async function joinSession(ctx: AppContext, actor: AuthUser, id: string, now = new Date()) {
  if (actor.role !== "Student") throw forbidden("Use the assigned teacher's host action")
  return ctx.db.transaction(async tx => {
    const [hint] = await tx.select().from(live_sessions).where(eq(live_sessions.id, id))
    if (!hint) throw notFound("Session not found")
    // Shared locks allow different learners to join concurrently; cancellation/admission changes wait until authorization finishes.
    if (hint.batch_id) await tx.select().from(cohort_batches).where(eq(cohort_batches.id, hint.batch_id)).for("share")
    await tx.select().from(live_sessions).where(eq(live_sessions.id, id)).for("share")
    const { session, batch } = await sessionFor(tx, actor, id)
    if (["Completed","Cancelled"].includes(batch.lifecycle) || !["Scheduled","Live"].includes(session.status)) throw conflict("This class has ended or was cancelled")
    if (!["Scheduled","Running"].includes(batch.lifecycle)) throw conflict("The batch is not ready to start yet")
    if (now.getTime()<session.starts_at.getTime()-batch.join_before_minutes*60000) throw conflict(`Joining opens ${batch.join_before_minutes} minutes before class`)
    if (now.getTime()>session.ends_at.getTime()+batch.join_after_minutes*60000) throw conflict("The join window has closed")
    await tx.insert(session_attendance).values({ session_id: id, student_id: actor.id, joined_at: now, last_joined_at: now }).onConflictDoUpdate({ target: [session_attendance.session_id,session_attendance.student_id], set: { last_joined_at: now, join_clicks: sql`${session_attendance.join_clicks}+1` } })
    await tx.insert(audit_events).values({ actor_id: actor.id, actor_role: actor.role, action: "session.join-click", target: id, outcome: "success" })
    return { url: `/live/${id}` }
  })
}
