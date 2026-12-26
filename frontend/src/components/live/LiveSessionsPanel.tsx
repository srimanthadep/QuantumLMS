import RecordingLibrary from "./RecordingLibrary"
import { useCallback, useEffect, useRef, useState } from "react"
import { useNavigate } from "react-router-dom"
import { RefreshCw, Video } from "lucide-react"
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui"
import { api } from "@/lib/api"
import { formatDateTime, formatTimeRange, formatDate } from "@/lib/utils"

export interface DatedSession {
  /** No batch, course or teacher: a class an administrator set up for invited people. */
  id: string; batch_id: string | null; batch_name: string; course_id: string | null; course_title: string | null; teacher_name: string | null; invited_count?: number; title: string
  starts_at: string; ends_at: string; timezone: string; status: "Scheduled" | "Live" | "Ended" | "Cancelled"
  actual_start: string | null; actual_end: string | null; join_before_minutes: number; join_after_minutes: number; joined_at: string | null; join_clicks: number | null
  /** The latest reschedule request; sent to teachers and administrators only. */
  reschedule_id?: string | null; reschedule_state?: string | null; reschedule_note?: string | null; proposed_starts_at?: string | null; proposed_ends_at?: string | null
}
/** A learner's classes: join, replay and their own join records. Staff use BatchSessionsPanel. */
export default function LiveSessionsPanel({ sessionId, attendanceOnly = false }: { sessionId?: string; attendanceOnly?: boolean }) {
  const navigate = useNavigate()
  const [sessions, setSessions] = useState<DatedSession[]>([]), [loading, setLoading] = useState(true), [error, setError] = useState("")
  const [filter, setFilter] = useState("upcoming"), [now, setNow] = useState(Date.now()), [offset, setOffset] = useState(0)
  const [busy, setBusy] = useState<string | null>(null), [selected, setSelected] = useState<DatedSession | null>(null)
  const [records, setRecords] = useState<{ student_id: string; name: string; joined_at: string; last_joined_at: string; join_clicks: number }[]>([])
  const [replaySession, setReplaySession] = useState<string | null>(null)
  // Only the newest load may write: switching the filter while an older load is in flight must not show its rows.
  const latest = useRef(0)
  const reload = useCallback(async () => {
    const call = ++latest.current
    try {
      const query = new URLSearchParams(); if (sessionId) query.set("id", sessionId)
      if (!sessionId && filter === "upcoming" && !attendanceOnly) query.set("from", new Date().toISOString())
      const r = await api.get<{ sessions: DatedSession[]; now: string }>(`/sessions?${query}`, { bypassCache: true }); if (call !== latest.current) return; setSessions(r.sessions); setOffset(Date.parse(r.now) - Date.now()); setError("")
    } catch (e) { if (call === latest.current) setError(e instanceof Error ? e.message : "Unable to load classes") } finally { if (call === latest.current) setLoading(false) }
  }, [sessionId, filter, attendanceOnly])
  useEffect(() => { void reload(); const timer = window.setInterval(() => void reload(), 15000); return () => window.clearInterval(timer) }, [reload])
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer) }, [])
  async function run(id: string, action: () => Promise<void>) { setBusy(id); setError(""); try { await action(); await reload() } catch (e) { setError(e instanceof Error ? e.message : "Unable to update this class") } finally { setBusy(null) } }
  async function openRecords(s: DatedSession) {
    await run(s.id, async () => {
      const r = await api.get<{ records: typeof records }>(`/sessions/${s.id}/attendance`, { bypassCache: true })
      setRecords(r.records); setSelected(s)
    })
  }
  return <section className="space-y-5">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-xl font-semibold">{attendanceOnly ? "Session attendance" : sessionId ? "Live class" : "Live sessions"}</h2><p className="mt-1 text-sm text-muted-foreground">{attendanceOnly ? "When you joined each class." : "Every class time is shown in the batch’s own time zone."}</p></div><div className="flex flex-wrap gap-2"><Button type="button" variant="outline" size="sm" onClick={() => void reload()} leftIcon={<RefreshCw />}>Refresh</Button></div></div>
    {error && <p role="alert" className="rounded-xl bg-danger-soft p-3 text-sm text-danger">{error}</p>}
    {!sessionId && !attendanceOnly && <div className="flex gap-2">{["upcoming", "all"].map(value => <Button type="button" size="sm" key={value} variant={filter === value ? "secondary" : "ghost"} aria-pressed={filter === value} onClick={() => setFilter(value)}>{value === "upcoming" ? "Upcoming" : "All sessions"}</Button>)}</div>}
    {loading ? <p role="status" className="p-6 text-sm text-muted-foreground">Loading classes…</p> : !sessions.length ? <div className="rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">No sessions available for this view. Your confirmed batch’s classes will appear after its schedule is saved.</div> : <div className="space-y-3">{sessions.map(s => {
      const clock = now + offset, open = Date.parse(s.starts_at) - s.join_before_minutes * 60000, close = Date.parse(s.ends_at) + s.join_after_minutes * 60000
      const eligible = ["Scheduled", "Live"].includes(s.status), joinOpen = eligible && clock >= open && clock <= close
      const remaining = Math.max(0, Math.ceil((open - clock) / 60000))
      return <article key={s.id} className="rounded-2xl border border-border bg-surface p-4 sm:p-5"><div className="flex flex-wrap items-start justify-between gap-4"><div className="min-w-0"><div className="mb-2 flex flex-wrap items-center gap-2"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${s.status === "Live" ? "bg-success-soft text-success" : s.status === "Cancelled" ? "bg-danger-soft text-danger" : "bg-surface-2 text-muted-foreground"}`}>{s.status}</span></div><h3 className="font-semibold">{s.title}</h3><p className="mt-1 text-sm text-muted-foreground">{s.batch_name}{s.batch_id && ` · ${s.teacher_name ?? "Teacher pending"}`}</p><p className="mt-3 text-sm">{formatDate(s.starts_at, s.timezone)}, {formatTimeRange(s.starts_at, s.ends_at, s.timezone)}</p>
        {!attendanceOnly && <p className="mt-3 text-xs text-muted-foreground">{!eligible ? "This class has ended or was cancelled." : clock > close ? "The join window has closed." : clock < open ? `Joining opens in ${remaining >= 1440 ? `${Math.floor(remaining / 1440)} days` : remaining >= 60 ? `${Math.floor(remaining / 60)}h ${remaining % 60}m` : `${remaining} minutes`}.` : `Joining is open until ${formatDateTime(new Date(close).toISOString(), s.timezone)}.`}</p>}
        {s.joined_at && <p className="mt-2 text-xs text-muted-foreground">First joined {formatDateTime(s.joined_at, s.timezone)} · joined {s.join_clicks} {s.join_clicks === 1 ? "time" : "times"}</p>}
      </div><div className="flex max-w-md flex-wrap justify-end gap-2">
        {!attendanceOnly && <Button type="button" size="sm" disabled={Boolean(busy) || !joinOpen} onClick={() => navigate(`/live/${s.id}`)} leftIcon={<Video />}>Join class</Button>}
        {s.status === "Ended" && s.batch_id && <Button type="button" size="sm" variant="outline" onClick={() => setReplaySession(replaySession === s.id ? null : s.id)}>Watch replay</Button>}
        <Button type="button" size="sm" variant="ghost" disabled={Boolean(busy)} onClick={() => void openRecords(s)}>Join records</Button>
      </div></div>
      {/* Opens under its own class, not at the end of a long list where it looked like nothing happened. */}
      {replaySession === s.id && <div className="mt-4 border-t border-border pt-4"><RecordingLibrary role="Student" sessionId={s.id} /></div>}</article>
    })}</div>}
    <Dialog open={Boolean(selected)} onOpenChange={v => { if (!v) setSelected(null) }}><DialogContent><DialogHeader><DialogTitle>Join records</DialogTitle><DialogDescription>{selected?.title}</DialogDescription></DialogHeader>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <div className="space-y-3">{records.length ? records.map(r => <div key={r.student_id} className="border-b border-border py-2 text-sm"><p className="font-medium">{r.name}</p><p className="text-muted-foreground">First joined {formatDateTime(r.joined_at, selected?.timezone)} · joined {r.join_clicks} {r.join_clicks === 1 ? "time" : "times"}</p></div>) : <p className="text-sm">You haven't joined this class.</p>}</div>
    </DialogContent></Dialog>
  </section>
}
