import RecordingLibrary from "./RecordingLibrary"
import RescheduleStatus from "./RescheduleStatus"
import { useCallback, useEffect, useRef, useState } from "react"
import { useNavigate } from "react-router-dom"
import { CalendarDays, ExternalLink, RefreshCw, Video } from "lucide-react"
import { Button, CustomSelect, DateTimePicker, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Input } from "@/components/ui"
import { api } from "@/lib/api"
import { formatDateTime, formatTimeRange, formatDate, fromZoneInput, toZoneInput, zoneLabel } from "@/lib/utils"
import { openMeetingLink } from "./useJoinClass"
import SessionScheduleForm, { PROVIDER_LABEL, ProviderFields, ScheduleField, type Links } from "./SessionScheduleForm"

export interface DatedSession {
  id: string; batch_id: string; batch_name: string; course_id: string; course_title: string; teacher_name: string; title: string
  starts_at: string; ends_at: string; timezone: string; status: "Scheduled" | "Live" | "Ended" | "Cancelled"; provider: string
  actual_start: string | null; actual_end: string | null; join_before_minutes: number; join_after_minutes: number; joined_at: string | null; join_clicks: number | null
  /** The latest reschedule request; sent to teachers and administrators only. */
  reschedule_id?: string | null; reschedule_state?: string | null; reschedule_note?: string | null; proposed_starts_at?: string | null; proposed_ends_at?: string | null
}
export default function LiveSessionsPanel({ role, batchId, sessionId, attendanceOnly = false }: { role: "Student" | "Teacher" | "Admin"; batchId?: string; sessionId?: string; attendanceOnly?: boolean }) {
  const author = role !== "Student"
  const navigate = useNavigate()
  const [sessions, setSessions] = useState<DatedSession[]>([]), [loading, setLoading] = useState(true), [error, setError] = useState(""), [message, setMessage] = useState("")
  const [filter, setFilter] = useState("upcoming"), [now, setNow] = useState(Date.now()), [offset, setOffset] = useState(0), [scheduling, setScheduling] = useState(false)
  const [busy, setBusy] = useState<string | null>(null), [selected, setSelected] = useState<DatedSession | null>(null), [operation, setOperation] = useState("attendance")
  const [reason, setReason] = useState(""), [newStart, setNewStart] = useState(""), [newEnd, setNewEnd] = useState(""), [override, setOverride] = useState("Scheduled")
  const [links, setLinks] = useState<Links>({ provider: "zoom_link", join_url: "", host_url: "", passcode: "" })
  const [records, setRecords] = useState<{ student_id: string; name: string; joined_at: string; last_joined_at: string; join_clicks: number }[]>([])
  const [replaySession, setReplaySession] = useState<string | null>(null)
  const [target, setTarget] = useState<{ url: string; passcode?: string | null } | null>(null)
  // Only the newest load may write: switching the filter while an older load is in flight must not show its rows.
  const latest = useRef(0)
  const reload = useCallback(async () => {
    const call = ++latest.current
    try {
      const query = new URLSearchParams(); if (batchId) query.set("batch_id", batchId); if (sessionId) query.set("id", sessionId)
      if (!sessionId && filter === "upcoming" && !attendanceOnly) query.set("from", new Date().toISOString())
      const r = await api.get<{ sessions: DatedSession[]; now: string }>(`/sessions?${query}`, { bypassCache: true }); if (call !== latest.current) return; setSessions(r.sessions); setOffset(Date.parse(r.now) - Date.now()); setError("")
    } catch (e) { if (call === latest.current) setError(e instanceof Error ? e.message : "Unable to load classes") } finally { if (call === latest.current) setLoading(false) }
  }, [batchId, sessionId, filter, attendanceOnly])
  useEffect(() => { void reload(); const timer = window.setInterval(() => void reload(), 15000); return () => window.clearInterval(timer) }, [reload])
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer) }, [])
  async function run(id: string, action: () => Promise<void>) { setBusy(id); setError(""); setMessage(""); try { await action(); await reload() } catch (e) { setError(e instanceof Error ? e.message : "Unable to update this class") } finally { setBusy(null) } }
  async function openMeeting(s: DatedSession) {
    // QuantumLive classes open the in-app classroom, which checks the seat and records the join.
    if (s.provider === "own_stream") return navigate(`/live/${s.id}`)
    setTarget(null)
    await run(s.id, async () => {
      setTarget(await openMeetingLink(s.id, author ? "host" : "join"))
      setMessage(author ? "Host link opened." : "Join click recorded. Presence in the external meeting is not verified.")
    })
  }
  async function openDetails(s: DatedSession, action: string) {
    await run(s.id, async () => {
      setReason(""); setOperation(action); setRecords([])
      if (action === "attendance") { const r = await api.get<{ records: typeof records }>(`/sessions/${s.id}/attendance`, { bypassCache: true }); setRecords(r.records) }
      if (action === "settings") { const r = await api.get<{ session: Links }>(`/sessions/${s.id}/settings`, { bypassCache: true }); setLinks({ provider: r.session.provider, join_url: r.session.join_url ?? "", host_url: r.session.host_url ?? "", passcode: r.session.passcode ?? "" }) }
      setNewStart(toZoneInput(s.starts_at, s.timezone)); setNewEnd(toZoneInput(s.ends_at, s.timezone)); setOverride(s.status); setSelected(s)
    })
  }
  return <section className="space-y-5">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-xl font-semibold">{attendanceOnly ? "Session attendance" : sessionId ? "Live class" : "Live sessions"}</h2><p className="mt-1 text-sm text-muted-foreground">{attendanceOnly ? "Join clicks are recorded per session. They do not verify presence in Zoom or Google Meet." : "Every class time is shown in the batch’s own time zone."}</p></div><div className="flex flex-wrap gap-2"><Button type="button" variant="outline" size="sm" onClick={() => void reload()} leftIcon={<RefreshCw />}>Refresh</Button>{author && <Button type="button" size="sm" onClick={() => setScheduling(!scheduling)} leftIcon={<CalendarDays />}>{scheduling ? "Close scheduler" : "Schedule classes"}</Button>}</div></div>
    {error && <p role="alert" className="rounded-xl bg-danger-soft p-3 text-sm text-danger">{error}</p>}{message && <p role="status" className="text-sm text-muted-foreground">{message}</p>}
    {target && <div className="rounded-xl border border-border bg-surface p-3 text-sm"><a className="font-medium text-primary-text underline" href={target.url} target="_blank" rel="noopener noreferrer">Open {author ? "host" : "meeting"} link</a>{target.passcode && <span className="ml-3">Passcode: {target.passcode}</span>}</div>}
    {scheduling && author && <SessionScheduleForm batchId={batchId} onSaved={() => void reload()} />}
    {!sessionId && !attendanceOnly && <div className="flex gap-2">{["upcoming", "all"].map(value => <Button type="button" size="sm" key={value} variant={filter === value ? "secondary" : "ghost"} aria-pressed={filter === value} onClick={() => setFilter(value)}>{value === "upcoming" ? "Upcoming" : "All sessions"}</Button>)}</div>}
    {loading ? <p role="status" className="p-6 text-sm text-muted-foreground">Loading classes…</p> : !sessions.length ? <div className="rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">No sessions available for this view. {author ? "Assign a teacher, set batch dates, and create a schedule to get started." : "Your confirmed batch’s classes will appear after its schedule is saved."}</div> : <div className="space-y-3">{sessions.map(s => {
      const clock = now + offset, open = Date.parse(s.starts_at) - s.join_before_minutes * 60000, close = Date.parse(s.ends_at) + s.join_after_minutes * 60000
      const eligible = ["Scheduled", "Live"].includes(s.status), joinOpen = eligible && clock >= open && clock <= close
      const remaining = Math.max(0, Math.ceil((open - clock) / 60000))
      return <article key={s.id} className="rounded-2xl border border-border bg-surface p-4 sm:p-5"><div className="flex flex-wrap items-start justify-between gap-4"><div className="min-w-0"><div className="mb-2 flex flex-wrap items-center gap-2"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${s.status === "Live" ? "bg-success-soft text-success" : s.status === "Cancelled" ? "bg-danger-soft text-danger" : "bg-surface-2 text-muted-foreground"}`}>{s.status}</span><span className="text-xs text-muted-foreground">{PROVIDER_LABEL[s.provider] ?? "Provider unavailable"}</span></div><h3 className="font-semibold">{s.title}</h3><p className="mt-1 text-sm text-muted-foreground">{s.batch_name} · {s.teacher_name ?? "Teacher pending"}</p><p className="mt-3 text-sm">{formatDate(s.starts_at, s.timezone)}, {formatTimeRange(s.starts_at, s.ends_at, s.timezone)}</p>
        {role !== "Student" && <RescheduleStatus session={s} role={role} busy={Boolean(busy)} onWithdraw={id => void run(s.id, async () => { await api.post(`/approvals/${id}/withdraw`, {}); setMessage("Request withdrawn. The class keeps its current time.") })} />}
        {!author && !attendanceOnly && <p className="mt-3 text-xs text-muted-foreground">{!eligible ? "This class has ended or was cancelled." : clock > close ? "The join window has closed." : clock < open ? `Joining opens in ${remaining >= 1440 ? `${Math.floor(remaining / 1440)} days` : remaining >= 60 ? `${Math.floor(remaining / 60)}h ${remaining % 60}m` : `${remaining} minutes`}.` : `Joining is open until ${formatDateTime(new Date(close).toISOString(), s.timezone)}.`}</p>}
        {s.joined_at && <p className="mt-2 text-xs text-muted-foreground">First join click: {formatDateTime(s.joined_at, s.timezone)} · {s.join_clicks} click(s)</p>}
      </div><div className="flex max-w-md flex-wrap justify-end gap-2">
        {!attendanceOnly && <Button type="button" size="sm" disabled={Boolean(busy) || (author ? s.status === "Cancelled" : !joinOpen)} onClick={() => void openMeeting(s)} leftIcon={author && s.provider !== "own_stream" ? <ExternalLink /> : <Video />}>{s.provider === "own_stream" ? (author ? "Start class" : "Join class") : author ? "Open host link" : "Join class"}</Button>}
        {author && s.status === "Scheduled" && <Button type="button" size="sm" variant="outline" disabled={Boolean(busy) || clock < open || clock > Date.parse(s.ends_at)} onClick={() => void run(s.id, async () => { await api.post(`/sessions/${s.id}/action`, { action: "start" }); setMessage("Class marked Live on the server.") })}>Start class</Button>}
        {author && s.status === "Live" && <Button type="button" size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => window.confirm("End this class for everyone? Everyone in the class is disconnected and it can't be reopened.") && void run(s.id, async () => { await api.post(`/sessions/${s.id}/action`, { action: "end" }); setMessage("Class ended. Upload the recording when it is ready.") })}>End class</Button>}
        {s.status === "Ended" && <Button type="button" size="sm" variant="outline" onClick={() => setReplaySession(replaySession === s.id ? null : s.id)}>{author ? "Manage recording" : "Watch replay"}</Button>}
        <Button type="button" size="sm" variant="ghost" disabled={Boolean(busy)} onClick={() => void openDetails(s, "attendance")}>Join records</Button>
        {author && eligible && <Button type="button" size="sm" variant="ghost" disabled={Boolean(busy)} onClick={() => void openDetails(s, "settings")}>Meeting settings</Button>}
        {author && s.status === "Scheduled" && clock < Date.parse(s.starts_at) && <><Button type="button" size="sm" variant="ghost" disabled={Boolean(busy)} onClick={() => void openDetails(s, "reschedule")}>Reschedule</Button><Button type="button" size="sm" variant="ghost" disabled={Boolean(busy)} onClick={() => void openDetails(s, "cancel")}>Cancel</Button></>}
        {role === "Admin" && <Button type="button" size="sm" variant="ghost" disabled={Boolean(busy)} onClick={() => void openDetails(s, "override")}>Override status</Button>}
      </div></div>
      {/* Opens under its own class, not at the end of a long list where it looked like nothing happened. */}
      {replaySession === s.id && <div className="mt-4 border-t border-border pt-4"><RecordingLibrary role={role} sessionId={s.id} batchId={batchId} /></div>}</article>
    })}</div>}
    <Dialog open={Boolean(selected)} onOpenChange={v => { if (!v) setSelected(null) }}><DialogContent><DialogHeader><DialogTitle>{operation === "attendance" ? "Join-click records" : operation === "settings" ? "Meeting settings" : `${operation[0].toUpperCase()}${operation.slice(1)} class`}</DialogTitle><DialogDescription>{selected?.title}</DialogDescription></DialogHeader>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      {operation === "attendance" ? <div className="space-y-3"><p className="text-sm text-muted-foreground">These records count link clicks, not verified presence in the external meeting.</p>{records.length ? records.map(r => <div key={r.student_id} className="border-b border-border py-2 text-sm"><p className="font-medium">{r.name}</p><p className="text-muted-foreground">{formatDateTime(r.joined_at, selected?.timezone)} · {r.join_clicks} click(s)</p></div>) : <p className="text-sm">No join clicks recorded.</p>}</div> : <div className="space-y-4">
        {operation === "settings" ? <><ProviderFields value={links} onChange={setLinks} /><Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void run(selected!.id, async () => { await api.post("/live/validate-link", links); setMessage("Link format is valid.") })}>Test link format</Button>{message && <p role="status" className="text-sm">{message}</p>}</> : <>
          {operation === "reschedule" && <><p className="text-xs text-muted-foreground">Times are in {zoneLabel(selected?.timezone)}. The batch dates still apply.{role === "Teacher" && ` ${"An administrator approves the new time first. Until then the class keeps its current time."}`}</p><ScheduleField label="New start"><DateTimePicker value={newStart} onChange={setNewStart} placeholder="Select new start" /></ScheduleField><ScheduleField label="New end"><DateTimePicker value={newEnd} min={newStart || undefined} onChange={setNewEnd} placeholder="Select new end" /></ScheduleField></>}
          {operation === "override" && <ScheduleField label="Status"><CustomSelect value={override} onChange={setOverride} options={["Scheduled", "Live", "Ended", "Cancelled"]} /></ScheduleField>}
          <ScheduleField label="Reason"><Input value={reason} onChange={e => setReason(e.target.value)} /></ScheduleField>
        </>}
        <Button type="button" disabled={Boolean(busy) || (operation !== "settings" && !reason.trim())} onClick={() => void run(selected!.id, async () => {
          let sent = false
          if (operation === "settings") await api.patch(`/sessions/${selected!.id}/settings`, links)
          else sent = Boolean((await api.post<{ approval: unknown }>(`/sessions/${selected!.id}/action`, { action: operation, reason, status: override, ...(operation === "reschedule" ? { starts_at: fromZoneInput(newStart, selected!.timezone), ends_at: fromZoneInput(newEnd, selected!.timezone) } : {}) })).approval)
          setSelected(null); setMessage(sent ? "Sent for approval. The class keeps its current time until an administrator approves the new one." : "Class updated.")
        })}>{busy ? "Saving…" : operation === "reschedule" && role === "Teacher" ? "Send for approval" : "Save change"}</Button>
      </div>}
    </DialogContent></Dialog>
  </section>
}
