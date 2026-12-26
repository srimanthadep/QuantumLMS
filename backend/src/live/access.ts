import { and, eq, sql } from "drizzle-orm"
import type { AuthUser } from "../auth/users.js"
import { isAdmin } from "../auth/access.js"
import type { Tx } from "../db/client.js"
import { batch_registrations, batch_teachers, cohort_batches, live_sessions, session_invites } from "../db/schema.js"
import { forbidden, notFound } from "../errors.js"
import { lockBatch } from "../learning/admission.js"

/**
 * A class an administrator set up on the Live classes page has no batch: its people are the session_invites rows. This stands
 * in for the batch, always open, so the join rules are the same code. Its recording can be watched for a year once approved.
 */
export const MEETING_JOIN_MINUTES = 15
export const MEETING_NAME = "Live class"
const MEETING = { id: "", name: MEETING_NAME, lifecycle: "Running", join_before_minutes: MEETING_JOIN_MINUTES, join_after_minutes: MEETING_JOIN_MINUTES,
  replay_enabled: true, replay_delay_hours: 0, access_expiry_months: 12, course_id: null } as unknown as typeof cohort_batches.$inferSelect

/** Locks the class's batch; a class without one has nothing to lock. */
export const lockScope = async (tx: Tx, batch: typeof cohort_batches.$inferSelect) => batch.id ? lockBatch(tx, batch.id) : batch

// batch_teachers is the only source of truth: a teacher removed from the batch loses its classes, even ones still listing them.
export async function assertBatchAuthor(db: Tx, user: AuthUser, batch: string) {
  if (isAdmin(user)) return
  if (user.role !== "Teacher") throw forbidden("Only an assigned teacher or administrator can manage this class")
  const [assignment] = await db.select().from(batch_teachers).where(and(eq(batch_teachers.batch_id, batch), eq(batch_teachers.teacher_id, user.id)))
  if (!assignment) throw forbidden("You are not assigned to this batch or session")
}
export async function sessionFor(db: Tx, user: AuthUser, id: string, author = false) {
  const [session] = await db.select().from(live_sessions).where(eq(live_sessions.id, id))
  if (!session) throw notFound("Session not found")
  if (!session.batch_id) {
    if (author && user.role !== "Teacher" && !isAdmin(user)) throw forbidden("Only an invited teacher or administrator can host this class")
    if (!isAdmin(user)) {
      const [invite] = await db.select().from(session_invites).where(and(eq(session_invites.session_id, id), eq(session_invites.user_id, user.id)))
      if (!invite) throw forbidden("You aren't invited to this class")
    }
    return { session, batch: { ...MEETING, ends_at: session.ends_at } }
  }
  const [batch] = await db.select().from(cohort_batches).where(eq(cohort_batches.id, session.batch_id))
  if (!batch) throw notFound("Batch not found")
  if (user.role === "Student" && !author) {
    const [registration] = await db.select().from(batch_registrations).where(and(eq(batch_registrations.batch_id, batch.id), eq(batch_registrations.student_id, user.id), eq(batch_registrations.state, "confirmed")))
    if (!registration) throw forbidden("You need a confirmed place in this exact batch")
  } else await assertBatchAuthor(db, user, batch.id)
  return { session, batch }
}
/** Batch-level access for content that is not tied to a class (batch-only videos). Same rule as a session: exact confirmed place, or an assigned author. */
export async function batchFor(db: Tx, user: AuthUser, id: string, author = false) {
  const [batch] = await db.select().from(cohort_batches).where(eq(cohort_batches.id, id))
  if (!batch) throw notFound("Batch not found")
  if (user.role === "Student" && !author) {
    const [registration] = await db.select().from(batch_registrations).where(and(eq(batch_registrations.batch_id, batch.id), eq(batch_registrations.student_id, user.id), eq(batch_registrations.state, "confirmed")))
    if (!registration) throw forbidden("You need a confirmed place in this exact batch")
  } else await assertBatchAuthor(db, user, batch.id)
  return { batch }
}
/** Uses the s/b aliases of session queries. Never broaden session access to course-only membership. */
export function sessionScope(user: AuthUser) {
  if (isAdmin(user)) return sql`true`
  const invited = sql`exists(select 1 from lms.session_invites si where si.session_id=s.id and si.user_id=${user.id}::uuid)`
  if (user.role === "Teacher") return sql`(exists(select 1 from lms.batch_teachers bt where bt.batch_id=b.id and bt.teacher_id=${user.id}::uuid) or ${invited})`
  // A confirmed registration in this exact batch is the entire entitlement. Course enrollment never grants a live class.
  if (user.role === "Student") return sql`(exists(select 1 from lms.batch_registrations br where br.batch_id=b.id and br.student_id=${user.id}::uuid and br.state='confirmed') or ${invited})`
  throw forbidden("Your role does not have access to live sessions")
}

export async function listSessions(db: Tx, user: AuthUser, input: { id?: string; batch_id?: string; from?: string; to?: string; meetings?: boolean } = {}) {
  // Only staff see the latest reschedule request; learners see the class's real one until it is approved.
  const student = user.role === "Student"
  const result = await db.execute(sql`select s.id,s.batch_id,s.teacher_id,s.occurrence_key,s.title,s.starts_at,s.ends_at,s.status,s.actual_start,s.actual_end,s.timezone,s.local_date,
    coalesce(b.name,${MEETING_NAME}) as batch_name,b.course_id,c.title as course_title,c.code as course_code,u.full_name as teacher_name,coalesce(b.join_before_minutes,${MEETING_JOIN_MINUTES}) as join_before_minutes,coalesce(b.join_after_minutes,${MEETING_JOIN_MINUTES}) as join_after_minutes,
    a.joined_at,a.join_clicks${student ? sql`` : sql`,(select count(*)::int from lms.session_invites si where si.session_id=s.id) as invited_count,q.id as reschedule_id,q.state as reschedule_state,q.decision_note as reschedule_note,q.proposed_starts_at,q.proposed_ends_at`}
    from lms.live_sessions s left join lms.cohort_batches b on b.id=s.batch_id left join lms.courses c on c.id=b.course_id left join lms.users u on u.id=s.teacher_id
    left join lms.session_attendance a on a.session_id=s.id and a.student_id=${user.id}::uuid
    ${student ? sql`` : sql`left join lateral (select * from lms.approval_requests ar where ar.kind='session.reschedule' and ar.target_id=s.id order by ar.created_at desc limit 1) q on true`}
    where ${sessionScope(user)} ${input.id ? sql`and s.id=${input.id}` : sql``} ${input.batch_id ? sql`and b.id=${input.batch_id}` : sql``} ${input.meetings ? sql`and s.batch_id is null` : sql``}
    ${input.from ? sql`and s.ends_at>=${input.from}::timestamptz` : sql``} ${input.to ? sql`and s.starts_at<=${input.to}::timestamptz` : sql``}
    order by s.starts_at desc,s.id desc limit 2000`)
  // The latest 2000, returned oldest first: a cap drops the oldest classes, never the upcoming ones.
  return result.rows.reverse()
}
