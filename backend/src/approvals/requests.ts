import { and, desc, eq, inArray, isNull } from "drizzle-orm"
import type { AuthUser } from "../auth/users.js"
import type { Tx } from "../db/client.js"
import { approval_requests, audit_events, cohort_batches, live_sessions, recordings, users } from "../db/schema.js"
import { fmtLocal } from "../lib/time.js"
import { notify } from "../modules/student/notify.js"

export const RECORDING_PUBLISH = "recording.publish"
export const SESSION_RESCHEDULE = "session.reschedule"
/** Who asks: a signed-in person, or the account behind something that happened on its own. */
type Actor = Pick<AuthUser, "id" | "full_name"> & { role: string }
export type ApprovalRequest = typeof approval_requests.$inferSelect

const MAX_NOTE = 1000
const clean = (note: string | undefined) => (note ?? "").trim().slice(0, MAX_NOTE)

/** The open request for a target, locked. Callers already hold the target's lock, so this never races a second insert. */
async function openFor(tx: Tx, kind: string, targetId: string) {
  return tx.select().from(approval_requests).where(and(eq(approval_requests.kind, kind), eq(approval_requests.target_id, targetId), eq(approval_requests.state, "Pending"))).for("update")
}

/** Saves the request, records it and tells every active administrator. */
async function createRequest(tx: Tx, actor: Actor, values: Omit<typeof approval_requests.$inferInsert, "requested_by">, text: { outcome: string; title: string; message: string }) {
  const [created] = await tx.insert(approval_requests).values({ ...values, requested_by: actor.id }).returning()
  await tx.insert(audit_events).values({ actor_id: actor.id, actor_role: actor.role, action: "approval.requested", target: created.id, outcome: text.outcome })
  const admins = await tx.select({ id: users.id }).from(users).where(and(inArray(users.role, ["Admin", "Super Admin"]), isNull(users.disabled_at)))
  for (const admin of admins) await notify(tx, admin.id, "system", text.title, text.message, "approvals", undefined, { key: `approval:${created.id}` })
  return created
}

/**
 * A teacher asks to publish the current reviewed version. Asking again for the same version returns the open request;
 * asking for a newer version closes the old one first. Every active administrator is notified.
 */
export async function openRecordingRequest(tx: Tx, actor: Actor, r: typeof recordings.$inferSelect, batch: Pick<typeof cohort_batches.$inferSelect, "id" | "name">, note?: string): Promise<ApprovalRequest> {
  const open = await openFor(tx, RECORDING_PUBLISH, r.id)
  const same = open.find((o) => o.target_version === r.version)
  if (same) return same
  for (const old of open) {
    await tx.update(approval_requests).set({ state: "Superseded", decided_by: actor.id, decided_at: new Date(), decision_note: "A newer version was submitted.", updated_at: new Date() }).where(eq(approval_requests.id, old.id))
  }
  return createRequest(tx, actor, { kind: RECORDING_PUBLISH, target_id: r.id, target_version: r.version, batch_id: batch.id || null, note: clean(note) }, {
    outcome: `recording ${r.id} v${r.version}`,
    title: "Recording waiting for approval",
    message: `${actor.full_name || "A teacher"} asked to publish "${r.title}" in ${batch.name}.`,
  })
}

type Session = typeof live_sessions.$inferSelect

/** A teacher asks to move a class. Asking again for the same time returns the open request; another time replaces it. */
export async function openRescheduleRequest(tx: Tx, actor: AuthUser, session: Session, batch: typeof cohort_batches.$inferSelect, starts: Date, ends: Date, note: string): Promise<ApprovalRequest> {
  const [open] = await openFor(tx, SESSION_RESCHEDULE, session.id)
  if (open && open.proposed_starts_at?.getTime() === starts.getTime() && open.proposed_ends_at?.getTime() === ends.getTime()) return open
  await closeRescheduleRequests(tx, actor, session, "A different time was requested.")
  return createRequest(tx, actor, { kind: SESSION_RESCHEDULE, target_id: session.id, target_version: 1, batch_id: batch.id, note: clean(note), proposed_starts_at: starts, proposed_ends_at: ends }, {
    outcome: `session ${session.id} to ${starts.toISOString()}`,
    title: "Class reschedule waiting for approval",
    message: `${actor.full_name || "A teacher"} asked to move "${session.title}" in ${batch.name} from ${fmtLocal(session.starts_at, session.timezone)} to ${fmtLocal(starts, session.timezone)}.`,
  })
}

/** Closes the open request once the class changes: "Approved" when it moved to exactly the requested time, otherwise superseded. */
export async function closeRescheduleRequests(tx: Tx, actor: AuthUser, session: Session, note: string, moved?: { starts: Date; ends: Date }) {
  for (const req of await openFor(tx, SESSION_RESCHEDULE, session.id)) {
    const approved = moved?.starts.getTime() === req.proposed_starts_at?.getTime() && moved?.ends.getTime() === req.proposed_ends_at?.getTime()
    await tx.update(approval_requests).set({ state: approved ? "Approved" : "Superseded", decided_by: actor.id, decided_at: new Date(), decision_note: clean(note), updated_at: new Date() }).where(eq(approval_requests.id, req.id))
    await tx.insert(audit_events).values({ actor_id: actor.id, actor_role: actor.role, action: approved ? "approval.approved" : "approval.superseded", target: req.id, outcome: clean(note) || `session ${session.id}` })
    if (!req.requested_by || req.requested_by === actor.id) continue
    const [title, message] = approved
      ? ["Reschedule approved", `"${session.title}" now starts ${fmtLocal(moved!.starts, session.timezone)}.${clean(note) ? ` Note: ${clean(note)}` : ""}`]
      : ["Reschedule request closed", `Your request to move "${session.title}" was closed because the class changed.`]
    await notify(tx, req.requested_by, "system", title, message, "live-class", undefined, { key: `approval-decision:${req.id}` })
  }
}

/**
 * Closes open requests when the recording changes or an administrator publishes it directly.
 * "Approved" applies only to a request for exactly the version being published; anything else is superseded.
 */
export async function closeRecordingRequests(
  tx: Tx,
  recordingId: string,
  outcome: "Approved" | "Superseded",
  opts: { actor: AuthUser; note: string; version?: number; title?: string; batchName?: string },
) {
  const open = await openFor(tx, RECORDING_PUBLISH, recordingId)
  if (!open.length) return
  let title = opts.title
  if (!title) title = (await tx.select({ title: recordings.title }).from(recordings).where(eq(recordings.id, recordingId)))[0]?.title ?? "your recording"
  for (const req of open) {
    const state = outcome === "Approved" && req.target_version === opts.version ? "Approved" : "Superseded"
    await tx.update(approval_requests).set({ state, decided_by: opts.actor.id, decided_at: new Date(), decision_note: opts.note, updated_at: new Date() }).where(eq(approval_requests.id, req.id))
    await tx.insert(audit_events).values({ actor_id: opts.actor.id, actor_role: opts.actor.role, action: state === "Approved" ? "approval.approved" : "approval.superseded", target: req.id, outcome: opts.note })
    if (req.requested_by && req.requested_by !== opts.actor.id) {
      if (state === "Approved") await notify(tx, req.requested_by, "system", "Recording approved", `"${title}" is now published${opts.batchName ? ` for ${opts.batchName}` : ""}.`, "recordings", undefined, { key: `approval-decision:${req.id}` })
      else await notify(tx, req.requested_by, "system", "Publish request closed", `Your request to publish "${title}" was closed because the recording changed. Submit it again when it's ready.`, "recordings", undefined, { key: `approval-decision:${req.id}` })
    }
  }
}

/** Latest request per recording, for showing its status next to the recording. */
export async function latestRecordingRequest(tx: Tx, recordingId: string) {
  const [row] = await tx
    .select({
      id: approval_requests.id,
      state: approval_requests.state,
      target_version: approval_requests.target_version,
      note: approval_requests.note,
      decision_note: approval_requests.decision_note,
      created_at: approval_requests.created_at,
      decided_at: approval_requests.decided_at,
    })
    .from(approval_requests)
    .where(and(eq(approval_requests.kind, RECORDING_PUBLISH), eq(approval_requests.target_id, recordingId)))
    .orderBy(desc(approval_requests.created_at))
    .limit(1)
  return row ?? null
}
