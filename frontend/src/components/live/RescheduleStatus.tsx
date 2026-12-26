import { Button } from "@/components/ui/button"
import { formatDate, formatTimeRange } from "@/lib/utils"
import type { DatedSession } from "./LiveSessionsPanel"

/** A class's open or declined reschedule request, shown under the class to the people who run it. */
export default function RescheduleStatus({ session: s, role, busy, onWithdraw }: { session: DatedSession; role: "Admin" | "Teacher"; busy: boolean; onWithdraw: (requestId: string) => void }) {
  if (s.status !== "Scheduled" || !s.reschedule_id || !s.proposed_starts_at || !s.proposed_ends_at) return null
  const when = `${formatDate(s.proposed_starts_at, s.timezone, { weekday: "short", day: "numeric", month: "short" })}, ${formatTimeRange(s.proposed_starts_at, s.proposed_ends_at, s.timezone)}`
  if (s.reschedule_state === "Rejected" && role === "Teacher")
    return <p className="mt-1.5 break-words text-caption text-danger">Move to {when} was declined{s.reschedule_note ? `: ${s.reschedule_note}` : "."}</p>
  if (s.reschedule_state !== "Pending") return null
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-warning">
      <span>{role === "Teacher" ? `Waiting for approval to move to ${when}` : `Teacher asked to move this to ${when}. Decide in Approvals.`}</span>
      {role === "Teacher" && (
        <Button type="button" size="sm" variant="ghost" className="-ml-2.5" disabled={busy} onClick={() => onWithdraw(s.reschedule_id!)}>
          Withdraw
        </Button>
      )}
    </div>
  )
}
