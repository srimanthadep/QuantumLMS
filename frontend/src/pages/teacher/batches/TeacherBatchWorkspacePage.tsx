import { useCallback, useEffect, useMemo, useState } from "react"
import { Link, useNavigate, useParams } from "react-router-dom"
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  Clock3,
  ExternalLink,
  Globe2,
  GraduationCap,
  Hourglass,
  MonitorPlay,
  Radio,
  Search,
  SearchX,
  TrendingUp,
  Users,
  X,
} from "lucide-react"
import { Avatar } from "@/components/ui/avatar"
import { Badge, type BadgeTone } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import EmptyState from "@/components/ui/empty-state"
import { Input } from "@/components/ui/input"
import { PageHeader } from "@/components/ui/page-header"
import { Progress } from "@/components/ui/progress"
import { Skeleton } from "@/components/ui/skeleton"
import { SegmentedControl, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import CourseCover from "@/components/shared/CourseCover"
import type { DatedSession } from "@/components/live/LiveSessionsPanel"
import { api } from "@/lib/api"
import { useResource } from "@/lib/resource"
import { cn } from "@/lib/utils"
import { Detail, Stat } from "@/pages/admin/views/batches/parts"
import BatchSessionsPanel from "@/pages/admin/views/batches/sessions/BatchSessionsPanel"
import BatchRecordingsPanel from "@/pages/admin/views/batches/recordings/BatchRecordingsPanel"
import { batchStatusTone, batchTimeline, formatShortDateRange, safeHref, seatTone, seatUtilization, SHORT_DELIVERY_MODE } from "@/pages/admin/views/batches/batchTheme"
import Student360Sheet from "@/pages/admin/views/shared/Student360Sheet"
import { useTabParam } from "@/pages/admin/views/shared/useTabParam"
import { teacherBatchTheme, toAdminBatch, type TeacherBatchDetail } from "./teacherBatch"

const TABS = ["overview", "learners", "sessions", "recordings"] as const
type TabId = (typeof TABS)[number]
type Learner = TeacherBatchDetail["students"][number]
type Filter = "All" | Learner["status"]

const STATUS_TONE: Record<Learner["status"], BadgeTone> = { Active: "success", Waitlisted: "warning", Completed: "info", Paused: "neutral", "At Risk": "danger" }
const WEEK = 7 * 86_400_000

/** Share of held classes attended, or null before any class has happened for this learner. */
const attendance = (s: Learner) => (s.sessions_held > 0 ? Math.round((s.sessions_attended / s.sessions_held) * 100) : null)
const lessonPct = (s: Learner, total: number) => (total > 0 ? Math.min(100, Math.round((s.completed_lessons / total) * 100)) : null)
const inactive = (s: Learner) => !s.last_activity || Date.now() - new Date(s.last_activity).getTime() > WEEK
const dateLabel = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—")
const ago = (iso: string | null) => {
  if (!iso) return "Not yet"
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000)
  return days <= 0 ? "Today" : days === 1 ? "Yesterday" : days < 30 ? `${days} days ago` : dateLabel(iso)
}

/** A teacher's view of one assigned batch at /teacher/batches/:batchId, laid out like the admin batch page. */
export default function TeacherBatchWorkspacePage() {
  const { batchId = "" } = useParams()
  const navigate = useNavigate()
  const res = useResource(batchId ? `teacher-batch:${batchId}` : null, () => api.get<TeacherBatchDetail>(`/teacher/batches/${encodeURIComponent(batchId)}`, { bypassCache: true }), 30_000)
  const [tab, setTab] = useTabParam(TABS, "overview")
  const [visited, setVisited] = useState<Set<TabId>>(() => new Set([tab]))
  useEffect(() => setVisited((prev) => (prev.has(tab) ? prev : new Set(prev).add(tab))), [tab])
  const [recordingFocus, setRecordingFocus] = useState<string | null>(null)
  const clearRecordingFocus = useCallback(() => setRecordingFocus(null), [])
  const [profile, setProfile] = useState<Learner | null>(null)
  const back = () => navigate("/teacher/batches")

  if (res.loading) {
    return (
      <div className="space-y-4" role="status" aria-label="Loading batch">
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-9 w-80" />
        <Skeleton className="h-36 w-full" />
        <Skeleton className="h-10 w-full max-w-xl" />
      </div>
    )
  }
  if (!res.data) {
    return (
      <div className="flex flex-col">
        <PageHeader breadcrumb={[{ label: "My batches", onClick: back }, { label: "Not found" }]} title="Batch not found" />
        <EmptyState
          icon={<SearchX aria-hidden="true" />}
          title="This batch isn't available"
          description={res.error?.message ?? "It may have been deleted, or you're no longer on its teaching team."}
          action={<Button variant="outline" leftIcon={<ArrowLeft aria-hidden="true" />} onClick={back}>My batches</Button>}
        />
      </div>
    )
  }

  const { batch: row, students } = res.data
  const enrolled = students.filter((s) => s.status !== "Waitlisted").length
  const waitlisted = students.length - enrolled
  const batch = toAdminBatch(row, { enrolled, waitlisted })
  const theme = teacherBatchTheme(batch, row.course_category)
  const seatPct = seatUtilization(enrolled, batch.maxSeats)
  const timeline = batchTimeline(batch)
  const meetingHref = safeHref(batch.meetingUrl)

  return (
    <div className="flex flex-col">
      <PageHeader
        breadcrumb={[{ label: "My batches", onClick: back }, { label: batch.name }]}
        eyebrow={batch.courseTitle ? (batch.courseCode ? `${batch.courseTitle} · ${batch.courseCode}` : batch.courseTitle) : "Live batch"}
        title={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="min-w-0 break-words">{batch.name}</span>
            <Badge tone={batchStatusTone(batch)} dot>
              {batch.lifecycle ?? batch.status}
            </Badge>
          </span>
        }
        description={[formatShortDateRange(batch.startDate, batch.endDate), batch.schedule, batch.instructor].filter(Boolean).join(" · ")}
        actions={
          <>
            {meetingHref && (
              <Button asChild variant="outline">
                <a href={meetingHref} target="_blank" rel="noopener noreferrer">
                  <ExternalLink aria-hidden="true" />
                  Open classroom
                </a>
              </Button>
            )}
            <Button asChild>
              <Link to="/teacher/live-class">
                <Radio aria-hidden="true" />
                Live classes
              </Link>
            </Button>
          </>
        }
      />

      {/* Summary strip */}
      <Card className="mb-5 overflow-hidden">
        <div className="grid grid-cols-1 md:grid-cols-[220px_minmax(0,1fr)]">
          <CourseCover title={batch.name} category={theme.category} showTitle={false} hoverZoom={false} className="hidden md:block md:aspect-auto md:h-full md:min-h-[140px]" />
          <dl className="grid grid-cols-2 gap-px bg-border lg:grid-cols-4">
            <Stat icon={Users} label="Learners" value={`${enrolled} / ${batch.maxSeats}`}>
              <div className="mt-2">
                <Progress value={seatPct} size="xs" tone={seatTone(seatPct)} label="Seats filled" />
                <p className="mt-1 text-[11px] tabular-nums text-muted-foreground">{waitlisted ? `${waitlisted} on the waitlist` : `${seatPct}% of seats filled`}</p>
              </div>
            </Stat>
            <Stat icon={Radio} label="Classes held" value={`${row.sessions_held} / ${row.sessions_total}`} hint={row.sessions_upcoming ? `${row.sessions_upcoming} upcoming` : "None scheduled ahead"} />
            <Stat icon={Hourglass} label="Progress" value={timeline.label}>
              {timeline.pct !== null && (
                <div className="mt-2">
                  <Progress value={timeline.pct} size="xs" tone={timeline.phase === "after" ? "info" : "success"} label="Batch timeline" />
                </div>
              )}
            </Stat>
            <Stat icon={MonitorPlay} label="Delivery" value={SHORT_DELIVERY_MODE[batch.deliveryMode]} hint={batch.timezone} />
          </dl>
        </div>
      </Card>

      <Tabs value={tab} onValueChange={setTab} variant="underline">
        <TabsList aria-label="Batch sections" className="w-full justify-start">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="learners">
            Learners <span className="tabular-nums text-subtle-foreground">{students.length}</span>
          </TabsTrigger>
          <TabsTrigger value="sessions">Live sessions</TabsTrigger>
          <TabsTrigger value="recordings">Recordings</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="mt-5">
          <Overview detail={res.data} batch={batch} onGo={setTab} onOpenLearner={setProfile} />
        </TabsContent>
        <TabsContent value="learners" className="mt-5">
          <Roster students={students} totalLessons={row.total_lessons} hasCourse={Boolean(row.course_id)} onOpen={setProfile} />
        </TabsContent>
        {/* Kept mounted once opened so their filters survive switching tabs. */}
        <TabsContent value="sessions" forceMount className="mt-5 data-[state=inactive]:hidden">
          {visited.has("sessions") && (
            <BatchSessionsPanel
              batchId={batch.id}
              role="Teacher"
              onOpenStudio={(s) => navigate(`/teacher/live-class/studio/${s.id}`)}
              onManageRecording={(sessionId) => {
                setRecordingFocus(sessionId)
                setTab("recordings")
              }}
            />
          )}
        </TabsContent>
        <TabsContent value="recordings" forceMount className="mt-5 data-[state=inactive]:hidden">
          {visited.has("recordings") && <BatchRecordingsPanel batchId={batch.id} focusSessionId={recordingFocus} onFocusHandled={clearRecordingFocus} />}
        </TabsContent>
      </Tabs>

      <Student360Sheet
        audience="teacher"
        studentId={profile?.id ?? null}
        preview={profile ? { name: profile.name, email: profile.email, avatar_url: profile.avatar_url, roll_number: profile.roll_number } : undefined}
        focusCourseId={row.course_id ?? undefined}
        onClose={() => setProfile(null)}
      />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Overview: how the class is doing, who needs attention, next classes and details.

function Overview({
  detail,
  batch,
  onGo,
  onOpenLearner,
}: {
  detail: TeacherBatchDetail
  batch: ReturnType<typeof toAdminBatch>
  onGo: (tab: TabId) => void
  onOpenLearner: (s: Learner) => void
}) {
  const { batch: row, teachers, students } = detail
  const [sessions, setSessions] = useState<DatedSession[] | null>(null)
  useEffect(() => {
    let cancelled = false
    api
      .get<{ sessions: DatedSession[] }>(`/sessions?${new URLSearchParams({ batch_id: row.id, from: new Date().toISOString() })}`, { bypassCache: true })
      .then((r) => !cancelled && setSessions(r.sessions ?? []))
      .catch(() => !cancelled && setSessions([]))
    return () => {
      cancelled = true
    }
  }, [row.id])

  const active = students.filter((s) => s.status !== "Waitlisted")
  const withAttendance = active.map(attendance).filter((v): v is number => v !== null)
  const avgAttendance = withAttendance.length ? Math.round(withAttendance.reduce((a, b) => a + b, 0) / withAttendance.length) : null
  const withProgress = active.map((s) => lessonPct(s, row.total_lessons)).filter((v): v is number => v !== null)
  const avgProgress = withProgress.length ? Math.round(withProgress.reduce((a, b) => a + b, 0) / withProgress.length) : null
  const atRisk = active.filter((s) => s.status === "At Risk").length
  const idle = active.filter(inactive).length
  const attention = active
    .filter((s) => s.status === "At Risk" || (attendance(s) ?? 100) < 75 || inactive(s))
    .sort((a, b) => (attendance(a) ?? 101) - (attendance(b) ?? 101))
    .slice(0, 5)
  const upcoming = (sessions ?? []).filter((s) => s.status !== "Cancelled").slice(0, 4)

  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
      <div className="flex min-w-0 flex-col gap-5">
        <Card className="p-5">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-[15px] font-semibold text-foreground">Class health</h3>
              <p className="text-caption text-muted-foreground">Attendance and lesson progress across the learners in this batch.</p>
            </div>
            <Button size="sm" variant="outline" rightIcon={<ArrowRight aria-hidden="true" />} onClick={() => onGo("learners")}>
              All learners
            </Button>
          </div>
          <div className="grid grid-cols-2 divide-border rounded-md bg-surface-2 sm:grid-cols-4 sm:divide-x">
            {[
              { label: "Avg. attendance", value: avgAttendance === null ? "—" : `${avgAttendance}%`, hint: avgAttendance === null ? "No classes held yet" : `${row.sessions_held} classes held` },
              { label: "Avg. lesson progress", value: avgProgress === null ? "—" : `${avgProgress}%`, hint: row.course_id ? `${row.total_lessons} lessons in the course` : "No course linked" },
              { label: "At risk", value: String(atRisk), hint: atRisk ? "Flagged by the team" : "Nobody flagged", warn: atRisk > 0 },
              { label: "Inactive 7+ days", value: String(idle), hint: idle ? "No lesson finished this week" : "Everyone active", warn: idle > 0 },
            ].map((m) => (
              <div key={m.label} className="px-4 py-3">
                <p className={cn("text-lg font-semibold tabular-nums text-foreground", m.warn && "text-warning")}>{m.value}</p>
                <p className="mt-0.5 text-[11px] font-medium text-muted-foreground">{m.label}</p>
                <p className="truncate text-[11px] text-subtle-foreground">{m.hint}</p>
              </div>
            ))}
          </div>
          {avgAttendance !== null && (
            <div className="mt-4 flex items-center gap-3">
              <span className="w-24 shrink-0 text-caption text-muted-foreground">Attendance</span>
              <Progress value={avgAttendance} size="sm" tone={avgAttendance >= 75 ? "success" : "warning"} label="Average attendance" className="flex-1" />
            </div>
          )}
          {avgProgress !== null && (
            <div className="mt-2 flex items-center gap-3">
              <span className="w-24 shrink-0 text-caption text-muted-foreground">Lessons</span>
              <Progress value={avgProgress} size="sm" tone="primary" label="Average lesson progress" className="flex-1" />
            </div>
          )}
        </Card>

        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3 p-5 pb-3">
            <div>
              <h3 className="text-[15px] font-semibold text-foreground">Needs your attention</h3>
              <p className="text-caption text-muted-foreground">At risk, attending under 75%, or inactive for a week</p>
            </div>
          </div>
          {attention.length === 0 ? (
            <div className="flex items-center gap-3 border-t border-border px-5 py-5 text-sm text-muted-foreground">
              <CheckCircle2 className="h-4 w-4 text-success" aria-hidden="true" />
              {active.length ? "Every learner is on track." : "No learners in this batch yet."}
            </div>
          ) : (
            <ul className="divide-y divide-border border-t border-border">
              {attention.map((s) => {
                const att = attendance(s)
                return (
                  <li key={s.id}>
                    <button type="button" onClick={() => onOpenLearner(s)} className="flex w-full items-center gap-3 px-5 py-3 text-left transition-colors hover:bg-surface-2/60">
                      <Avatar src={s.avatar_url} name={s.name} size="sm" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-foreground">{s.name}</p>
                        <p className="truncate text-caption text-muted-foreground">
                          {[att !== null && `${att}% attendance`, `last active ${ago(s.last_activity).toLowerCase()}`].filter(Boolean).join(" · ")}
                        </p>
                      </div>
                      {s.status === "At Risk" ? (
                        <Badge tone="danger" size="sm">At risk</Badge>
                      ) : (
                        <AlertTriangle className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
                      )}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </Card>
      </div>

      <div className="flex min-w-0 flex-col gap-5">
        <Card>
          <div className="flex items-center justify-between gap-3 p-5 pb-3">
            <div>
              <h3 className="text-[15px] font-semibold text-foreground">Next classes</h3>
              <p className="text-caption text-muted-foreground">Upcoming live sessions</p>
            </div>
            <Button size="sm" variant="ghost" className="text-primary-text hover:text-primary-text" rightIcon={<ArrowRight aria-hidden="true" />} onClick={() => onGo("sessions")}>
              All
            </Button>
          </div>
          {sessions === null ? (
            <div className="space-y-2 border-t border-border p-5">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : upcoming.length === 0 ? (
            <p className="border-t border-border px-5 py-5 text-sm text-muted-foreground">No classes scheduled yet.</p>
          ) : (
            <ul className="divide-y divide-border border-t border-border">
              {upcoming.map((s) => {
                const d = new Date(s.starts_at)
                return (
                  <li key={s.id} className="flex items-center gap-3 px-5 py-3">
                    <div className="flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-md bg-surface-2 text-center" aria-hidden="true">
                      <span className="text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">{d.toLocaleDateString(undefined, { month: "short" })}</span>
                      <span className="text-sm font-semibold tabular-nums leading-none text-foreground">{d.getDate()}</span>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-foreground">{s.title}</p>
                      <p className="truncate text-caption text-muted-foreground">
                        {d.toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })} · {s.teacher_name}
                      </p>
                    </div>
                    {s.status === "Live" && (
                      <Badge tone="live" size="sm" dot>
                        Live
                      </Badge>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </Card>

        <Card className="p-5">
          <h3 className="mb-3 text-[15px] font-semibold text-foreground">Teaching team</h3>
          {teachers.length === 0 ? (
            <p className="text-sm text-muted-foreground">No teachers assigned.</p>
          ) : (
            <ul className="space-y-3">
              {teachers.map((t) => (
                <li key={t.id} className="flex items-center gap-3">
                  <Avatar src={t.avatar_url} name={t.name} size="sm" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">{t.name}</p>
                    <p className="truncate text-caption text-muted-foreground">{t.email}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="p-5">
          <h3 className="mb-3 text-[15px] font-semibold text-foreground">Details</h3>
          <dl className="space-y-2.5 text-sm">
            <Detail icon={BookOpen} label="Course" value={batch.courseTitle || "None"} />
            <Detail icon={Users} label="Lead instructor" value={batch.instructor || "Not assigned"} />
            <Detail icon={CalendarDays} label="Dates" value={formatShortDateRange(batch.startDate, batch.endDate)} />
            <Detail icon={Clock3} label="Schedule" value={batch.schedule || "Not set"} />
            <Detail icon={Globe2} label="Timezone" value={batch.timezone} />
            <Detail icon={MonitorPlay} label="Replays" value={!row.replay_enabled ? "Off" : batch.deliveryMode === "Self-Paced" ? "Self-paced" : `${batch.replayDelayHours}h after class`} />
            <Detail icon={Hourglass} label="Access" value={`${batch.accessExpiryMonths} months`} />
          </dl>
          <div className="mt-4 flex flex-wrap gap-1.5 border-t border-border pt-4">
            {(
              [
                ["liveChat", "Live chat"],
                ["doubtClearing", "Doubt clearing"],
                ["aiTutor", "AI tutor"],
                ["certificate", "Certificate"],
              ] as const
            ).map(([key, label]) => (
              <Badge key={key} tone={batch.features?.[key] ? "primary" : "neutral"} size="sm" className={cn(!batch.features?.[key] && "line-through opacity-70")}>
                {label}
              </Badge>
            ))}
          </div>
          {row.notes && <p className="mt-4 border-t border-border pt-4 text-caption leading-relaxed text-muted-foreground">{row.notes}</p>}
        </Card>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Learners: the roster with attendance and progress; a row opens the learner's 360 view.

function Roster({ students, totalLessons, hasCourse, onOpen }: { students: Learner[]; totalLessons: number; hasCourse: boolean; onOpen: (s: Learner) => void }) {
  const [search, setSearch] = useState("")
  const [filter, setFilter] = useState<Filter>("All")
  const counts = useMemo(() => students.reduce<Record<string, number>>((m, s) => ((m[s.status] = (m[s.status] ?? 0) + 1), m), {}), [students])
  const options = (["All", "Active", "At Risk", "Paused", "Completed", "Waitlisted"] as Filter[])
    .filter((f) => f === "All" || counts[f])
    .map((f) => ({ value: f, label: f === "All" ? `All ${students.length}` : `${f} ${counts[f]}` }))
  const q = search.trim().toLowerCase()
  const visible = students.filter((s) => (filter === "All" || s.status === filter) && (!q || [s.name, s.email, s.roll_number].some((v) => v.toLowerCase().includes(q))))

  if (!students.length) {
    return <EmptyState icon={<GraduationCap aria-hidden="true" />} title="No learners yet" description="Learners appear here once an admin adds them to this batch." />
  }

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-col gap-3 border-b border-border p-3 sm:flex-row sm:items-center sm:p-4">
        <Input
          leading={<Search className="h-3.5 w-3.5" aria-hidden="true" />}
          trailing={
            search ? (
              <button type="button" onClick={() => setSearch("")} aria-label="Clear search" className="text-muted-foreground transition-colors hover:text-foreground">
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null
          }
          aria-label="Search learners"
          placeholder="Search name, email or roll number"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          wrapperClassName="sm:max-w-xs sm:flex-1"
        />
        <div className="overflow-x-auto sm:ml-auto">
          <SegmentedControl size="sm" aria-label="Filter learners" options={options} value={filter} onChange={setFilter} />
        </div>
      </div>
      {visible.length === 0 ? (
        <p className="px-5 py-8 text-center text-sm text-muted-foreground">No learners match.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] border-collapse text-left text-sm">
            <caption className="sr-only">Learners in this batch with attendance and lesson progress. Select a learner to open their profile.</caption>
            <thead>
              <tr className="border-b border-border bg-surface-2/80 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                <th className="px-4 py-3">Learner</th>
                <th className="px-3 py-3">Status</th>
                <th className="px-3 py-3">Attendance</th>
                {hasCourse && <th className="px-3 py-3">Lessons</th>}
                <th className="hidden px-3 py-3 md:table-cell">Last active</th>
                <th className="hidden px-3 py-3 lg:table-cell">Joined</th>
                <th className="w-10 px-3 py-3"><span className="sr-only">Open</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {visible.map((s) => {
                const att = attendance(s)
                const pct = lessonPct(s, totalLessons)
                return (
                  <tr key={s.id} onClick={() => onOpen(s)} className="group cursor-pointer transition-colors hover:bg-surface-2/60">
                    <td className="px-4 py-3">
                      <button type="button" onClick={(e) => { e.stopPropagation(); onOpen(s) }} className="flex min-w-0 items-center gap-3 text-left focus-visible:outline-none" aria-label={`Open ${s.name}'s profile`}>
                        <Avatar src={s.avatar_url} name={s.name} size="sm" />
                        <span className="min-w-0">
                          <span className="block truncate font-medium text-foreground group-hover:text-primary-text">{s.name}</span>
                          <span className="block truncate text-caption text-muted-foreground">{[s.roll_number, s.email].filter(Boolean).join(" · ")}</span>
                        </span>
                      </button>
                    </td>
                    <td className="px-3 py-3"><Badge tone={STATUS_TONE[s.status]} size="sm">{s.status}</Badge></td>
                    <td className="px-3 py-3">
                      {att === null ? (
                        <span className="text-caption text-subtle-foreground">No classes yet</span>
                      ) : (
                        <span className={cn("font-medium tabular-nums", att < 75 ? "text-warning" : "text-foreground")}>
                          {att}% <span className="font-normal text-muted-foreground">({s.sessions_attended}/{s.sessions_held})</span>
                        </span>
                      )}
                    </td>
                    {hasCourse && (
                      <td className="px-3 py-3">
                        <div className="flex w-36 items-center gap-2">
                          <Progress value={pct ?? 0} size="xs" tone={(pct ?? 0) >= 100 ? "success" : "primary"} label={`${s.name} lesson progress`} className="flex-1" />
                          <span className="w-9 text-right text-caption font-semibold tabular-nums text-foreground">{pct ?? 0}%</span>
                        </div>
                      </td>
                    )}
                    <td className={cn("hidden px-3 py-3 text-caption md:table-cell", inactive(s) ? "text-warning" : "text-muted-foreground")}>{ago(s.last_activity)}</td>
                    <td className="hidden px-3 py-3 text-caption text-muted-foreground lg:table-cell">{dateLabel(s.enrolled_at)}</td>
                    <td className="px-3 py-3 text-right"><TrendingUp className="ml-auto h-4 w-4 text-subtle-foreground transition-colors group-hover:text-primary-text" aria-hidden="true" /></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}
