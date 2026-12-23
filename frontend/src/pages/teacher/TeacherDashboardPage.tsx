import { useMemo, useState } from "react"
import { useNavigate } from "react-router-dom"
import {
  ArrowRight,
  BarChart3,
  BellRing,
  BookOpen,
  CalendarPlus,
  Check,
  CircleCheck,
  Clock,
  LineChart,
  MessageCircleQuestion,
  Users,
  type LucideIcon,
} from "lucide-react"
import { Avatar, Badge, Button, Card, CardContent, CardHeader, CardTitle, EmptyState, PageHeader, Progress, Skeleton, StatCard } from "@/components/ui"
import Stagger, { StaggerItem } from "@/components/motion/Stagger"
import CourseCover from "@/components/shared/CourseCover"
import ClassTrend, { useTeacherAnalytics } from "@/components/teacher/ClassTrend"
import IconTile, { type IconTone } from "@/components/teacher/IconTile"
import LiveSessionHero from "@/components/teacher/LiveSessionHero"
import ScheduleSessionDialog from "@/components/teacher/ScheduleSessionDialog"
import StudentDrawer from "@/components/teacher/StudentDrawer"
import { cn } from "@/lib/utils"
import { useTeacherData } from "./teacherStore"
import {
  addDays,
  averageOf,
  courseArt,
  DEMO_DATE,
  DEMO_NOW,
  DOUBT_PRIORITY_TONE,
  EVENT_STYLE,
  firstName,
  formatTime,
  greeting,
  isAhead,
  minutesOf,
  nextSession,
  pct,
  relativeTo,
  riskReasons,
  startOfWeek,
  toDate,
} from "./teacherUtils"

const PRIORITY_RANK = { High: 0, Medium: 1, Low: 2 } as const
const NOW_MIN = DEMO_NOW.getHours() * 60 + DEMO_NOW.getMinutes()
const NOW_LABEL = formatTime(`${DEMO_NOW.getHours()}:${DEMO_NOW.getMinutes()}`)

interface AgendaItem {
  id: string
  title: string
  start: string
  end: string
  meta: string
  kind: "session" | "event"
  tone: string
  live: boolean
  state: "done" | "now" | "next"
}

function SectionCard({
  title,
  icon,
  tone = "primary",
  action,
  children,
  className,
}: {
  title: string
  icon: LucideIcon
  tone?: IconTone
  action?: React.ReactNode
  children: React.ReactNode
  className?: string
}) {
  return (
    <Card className={cn("flex min-w-0 flex-col", className)}>
      <CardHeader className="flex-row items-center justify-between gap-3 space-y-0 pb-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <IconTile icon={icon} tone={tone} />
          <CardTitle className="truncate">{title}</CardTitle>
        </div>
        {action}
      </CardHeader>
      <CardContent className="flex flex-1 flex-col">{children}</CardContent>
    </Card>
  )
}

/** Teaching command center: the live class, today's agenda and the work waiting on the teacher. */
export default function TeacherDashboardPage() {
  const navigate = useNavigate()
  const { teacherName, sessions, events, doubts, students, courses, loaded } = useTeacherData()
  const analytics = useTeacherAnalytics()
  const [scheduleOpen, setScheduleOpen] = useState(false)
  const [drawerId, setDrawerId] = useState<string | null>(null)

  const live = sessions.find((s) => s.status === "Live Now")
  const next = useMemo(() => nextSession(sessions.filter((s) => s.status !== "Live Now")), [sessions])
  const focus = live ?? next

  const openDoubts = useMemo(
    () =>
      doubts
        .filter((d) => d.status !== "Resolved")
        .sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]),
    [doubts],
  )
  const watchlist = useMemo(
    () =>
      students
        .map((s) => ({ s, reasons: riskReasons(s) }))
        .filter((x) => x.s.status === "Needs Attention" || x.reasons.length > 0)
        .sort((a, b) => b.reasons.length - a.reasons.length || (a.s.average ?? 100) - (b.s.average ?? 100))
        .slice(0, 4),
    [students],
  )

  const agenda = useMemo<AgendaItem[]>(() => {
    const state = (start: string, end: string): AgendaItem["state"] => {
      const a = minutesOf(start)
      const b = Math.max(a + 1, minutesOf(end))
      return NOW_MIN >= b ? "done" : NOW_MIN >= a ? "now" : "next"
    }
    const fromSessions: AgendaItem[] = sessions
      .filter((s) => s.scheduledDate === DEMO_DATE && s.status !== "Cancelled")
      .map((s) => ({
        id: s.id,
        title: s.title,
        start: s.startTime,
        end: s.endTime,
        meta: `${s.courseCode} · ${s.platform}`,
        kind: "session",
        tone: "bg-primary",
        live: s.status === "Live Now",
        state: s.status === "Live Now" ? "now" : s.status === "Completed" ? "done" : state(s.startTime, s.endTime),
      }))
    const fromEvents: AgendaItem[] = events
      .filter((e) => e.startDate === DEMO_DATE)
      .map((e) => ({
        id: e.id,
        title: e.title,
        start: e.startTime,
        end: e.endTime,
        meta: e.location ?? e.category,
        kind: "event",
        tone: EVENT_STYLE[e.category].dot,
        live: false,
        state: state(e.startTime, e.endTime),
      }))
    return [...fromSessions, ...fromEvents].sort((a, b) => minutesOf(a.start) - minutesOf(b.start))
  }, [sessions, events])
  const nowIndex = agenda.findIndex((i) => i.state !== "done")

  const termStats = useMemo(() => {
    const lessons = courses.flatMap((c) => c.modules.flatMap((m) => m.lessons))
    const weekStart = startOfWeek(DEMO_NOW)
    const weekEnd = addDays(weekStart, 7)
    return {
      lessons: lessons.length,
      delivered: lessons.filter((l) => l.completed).length,
      weekClasses: sessions.filter((s) => {
        const d = toDate(s.scheduledDate)
        return s.status !== "Cancelled" && d >= weekStart && d < weekEnd
      }).length,
    }
  }, [courses, sessions])

  const avgAttendance = averageOf(students.map((s) => s.attendance))
  const classAverage = averageOf(students.map((s) => s.average))
  const assignmentAverage = averageOf((analytics.data?.assignments ?? []).map((a) => a.average))
  const ahead = sessions.filter((s) => isAhead(s)).length
  const today = DEMO_NOW.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })

  const openFocus = () => navigate(focus ? `/teacher/live-class/studio/${focus.id}` : "/teacher/live-class")

  return (
    <div className="flex w-full min-w-0 flex-col">
      <PageHeader
        eyebrow={today}
        title={`${greeting()}, ${firstName(teacherName)}`}
        description={loaded ? `${agenda.filter((a) => a.state !== "done").length} things on today's agenda and ${openDoubts.length} open doubts.` : "Loading your day…"}
        actions={
          <Button variant="outline" leftIcon={<CalendarPlus aria-hidden="true" />} onClick={() => setScheduleOpen(true)}>
            Schedule class
          </Button>
        }
      />

      <Stagger className="flex flex-col gap-5" stagger={0.055}>
        {focus && (
          <StaggerItem>
            <LiveSessionHero session={focus} onPrimary={openFocus} />
          </StaggerItem>
        )}

        <StaggerItem>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Key numbers">
            <StatCard
              loading={!loaded}
              title="Learners"
              value={students.length}
              trend={avgAttendance === null ? "No attendance yet" : `${avgAttendance}% attendance`}
              tone="primary"
              icon={Users}
              onClick={() => navigate("/teacher/students")}
            />
            <StatCard
              loading={!loaded}
              title="Class average"
              value={pct(classAverage)}
              trend={classAverage === null ? "Nothing graded yet" : "Released scores and quizzes"}
              tone="success"
              icon={LineChart}
              onClick={() => navigate("/teacher/analytics")}
            />
            <StatCard
              loading={!loaded}
              title="Open doubts"
              value={openDoubts.length}
              trend={openDoubts.length ? "Waiting for an answer" : "All answered"}
              tone="danger"
              icon={MessageCircleQuestion}
              onClick={() => navigate("/teacher/doubts")}
            />
            <StatCard
              loading={!loaded}
              title="Classes ahead"
              value={ahead}
              trend={`${termStats.weekClasses} this week`}
              tone="warning"
              icon={Clock}
              onClick={() => navigate("/teacher/live-class")}
            />
          </div>
        </StaggerItem>

        <StaggerItem>
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.45fr)_minmax(320px,0.8fr)]">
            <Card className="min-w-0 overflow-hidden">
              <CardHeader>
                <div className="flex items-center gap-2.5">
                  <IconTile icon={BarChart3} />
                  <CardTitle>Class pulse</CardTitle>
                </div>
                <p className="mt-2 text-sm text-muted-foreground">Attendance and released scores over the last eight weeks.</p>
              </CardHeader>
              <CardContent>
                <ClassTrend analytics={analytics} />
              </CardContent>
            </Card>

            <SectionCard
              title="Today"
              icon={Clock}
              tone="info"
              action={
                <Button size="sm" variant="ghost" rightIcon={<ArrowRight aria-hidden="true" />} onClick={() => navigate("/teacher/live-class?view=calendar")}>
                  Calendar
                </Button>
              }
            >
              {!loaded ? (
                <Skeleton className="h-24 w-full" />
              ) : agenda.length === 0 ? (
                <EmptyState size="sm" icon={<CalendarPlus aria-hidden="true" />} title="Nothing scheduled today" action={<Button size="sm" onClick={() => setScheduleOpen(true)}>Schedule a class</Button>} />
              ) : (
                <ol className="relative flex flex-col" aria-label="Today's agenda">
                  {agenda.map((item, i) => (
                    <li key={item.id}>
                      {i === nowIndex && (
                        <div className="relative flex items-center gap-2 py-1.5">
                          <span className="h-2 w-2 rounded-full bg-danger" aria-hidden="true" />
                          <span className="h-px flex-1 bg-danger/40" aria-hidden="true" />
                          <span className="text-[11px] font-semibold tabular-nums text-danger">Now · {NOW_LABEL}</span>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          item.kind === "session"
                            ? navigate(item.live ? `/teacher/live-class/studio/${item.id}` : "/teacher/live-class")
                            : navigate("/teacher/live-class?view=calendar")
                        }
                        className={cn(
                          "group relative flex w-full gap-3 rounded-md py-2 pl-0 pr-2 text-left transition-colors hover:bg-surface-2",
                          item.state === "done" && "opacity-70",
                        )}
                      >
                        <span className="relative flex w-2 shrink-0 justify-center pt-1.5" aria-hidden="true">
                          {i < agenda.length - 1 && <span className="absolute left-1/2 top-4 h-[calc(100%+4px)] w-px -translate-x-1/2 bg-border" />}
                          <span className="relative flex h-2 w-2">
                            {item.state === "now" && <span className={cn("absolute inset-0 animate-[q-pulse-ring_1.4s_ease-out_infinite] rounded-full", item.live ? "bg-danger" : item.tone)} />}
                            <span className={cn("relative h-2 w-2 rounded-full", item.state === "done" ? "bg-border-strong" : item.live ? "bg-danger" : item.tone)} />
                          </span>
                        </span>
                        <span className="w-16 shrink-0 pt-0.5 text-caption font-medium tabular-nums text-muted-foreground">{formatTime(item.start)}</span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-2">
                            <span className="truncate text-sm font-medium text-foreground">{item.title}</span>
                            {item.live && (
                              <Badge tone="live" size="sm">
                                Live
                              </Badge>
                            )}
                          </span>
                          <span className="block truncate text-caption text-muted-foreground">{item.meta}</span>
                        </span>
                        {item.state === "done" && <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-label="Done" />}
                      </button>
                    </li>
                  ))}
                </ol>
              )}
              {next && next.scheduledDate !== DEMO_DATE && (
                <p className="mt-3 border-t border-border pt-3 text-caption text-muted-foreground">
                  Next class {relativeTo(next.scheduledDate, next.startTime)}: <span className="font-medium text-foreground">{next.title}</span>
                </p>
              )}
            </SectionCard>
          </div>
        </StaggerItem>

        <StaggerItem>
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <SectionCard
              title="Doubts to answer"
              icon={MessageCircleQuestion}
              tone="danger"
              action={
                <Button size="sm" variant="ghost" rightIcon={<ArrowRight aria-hidden="true" />} onClick={() => navigate("/teacher/doubts")}>
                  Inbox
                </Button>
              }
            >
              {!loaded ? (
                <Skeleton className="h-24 w-full" />
              ) : openDoubts.length === 0 ? (
                <EmptyState size="sm" icon={<Check aria-hidden="true" />} title="Inbox zero" description="Every question has an answer." />
              ) : (
                <ul className="-mx-2 flex flex-col">
                  {openDoubts.slice(0, 4).map((d) => (
                    <li key={d.id}>
                      <button
                        type="button"
                        onClick={() => navigate(`/teacher/doubts?doubt=${d.id}`)}
                        className="group flex w-full items-start gap-3 rounded-md px-2 py-2.5 text-left transition-colors hover:bg-surface-2"
                      >
                        <Avatar src={d.studentAvatar} name={d.studentName} size="sm" />
                        <span className="min-w-0 flex-1">
                          <span className="line-clamp-1 text-sm font-medium text-foreground">{d.questionTitle}</span>
                          <span className="block truncate text-caption text-muted-foreground">
                            {firstName(d.studentName)} · {d.courseCode} · {d.submittedAt}
                          </span>
                        </span>
                        <Badge tone={DOUBT_PRIORITY_TONE[d.priority]}>{d.priority}</Badge>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </SectionCard>

            <SectionCard
              title="Check in with"
              icon={BellRing}
              tone="info"
              action={
                <Button size="sm" variant="ghost" rightIcon={<ArrowRight aria-hidden="true" />} onClick={() => navigate("/teacher/students")}>
                  Students
                </Button>
              }
            >
              {!loaded ? <Skeleton className="h-24 w-full" /> : watchlist.length === 0 && <EmptyState size="sm" icon={<Check aria-hidden="true" />} title="Nobody needs a check-in" />}
              <ul className="-mx-2 flex flex-col">
                {watchlist.map(({ s, reasons }) => (
                  <li key={s.id} className="flex items-center gap-2 rounded-md px-2 py-2 transition-colors hover:bg-surface-2">
                    <button type="button" onClick={() => setDrawerId(s.id)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                      <Avatar src={s.image} name={s.name} size="sm" />
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-foreground">{s.name}</span>
                        <span className="mt-0.5 flex flex-wrap gap-1">
                          {(reasons.length ? reasons : [{ label: s.status, tone: "warning" as const }]).map((r) => (
                            <Badge key={r.label} tone={r.tone} size="sm">
                              {r.label}
                            </Badge>
                          ))}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </SectionCard>
          </div>
        </StaggerItem>

        <StaggerItem>
            <SectionCard
              title="Course pulse"
              icon={BookOpen}
              action={
                <Button size="sm" variant="ghost" rightIcon={<ArrowRight aria-hidden="true" />} onClick={() => navigate("/teacher/courses")}>
                  All courses
                </Button>
              }
            >
              <ul className="-mx-2 flex flex-col">
                {courses.map((c) => {
                  const upcoming = nextSession(sessions.filter((s) => s.courseId === c.id))
                  return (
                    <li key={c.id}>
                      <button
                        type="button"
                        onClick={() => navigate(`/teacher/courses/${c.id}`)}
                        className="group grid w-full grid-cols-[64px_minmax(0,1fr)] items-center gap-3 rounded-md px-2 py-2.5 text-left transition-colors hover:bg-surface-2 sm:grid-cols-[64px_minmax(0,1fr)_160px]"
                      >
                        <CourseCover title={c.name} category={courseArt(c.id)} image={c.thumbnail} showTitle={false} className="aspect-[16/10] rounded-md" />
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium text-foreground">{c.name}</span>
                          <span className="block truncate text-caption text-muted-foreground">
                            {c.code} · {c.enrolledStudentsCount} learners
                            {upcoming ? ` · ${upcoming.status === "Live Now" ? "live now" : `next ${relativeTo(upcoming.scheduledDate, upcoming.startTime)}`}` : ""}
                          </span>
                        </span>
                        <span className="col-span-2 flex items-center gap-2 sm:col-span-1">
                          <Progress value={c.progress} size="sm" label={`${c.name} ${c.progress}% delivered`} />
                          <span className="w-9 shrink-0 text-right text-sm font-medium tabular-nums text-foreground">{c.progress}%</span>
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
              <div className="mt-auto pt-4">
                <dl className="grid grid-cols-3 gap-3 border-t border-border pt-4">
                  {[
                    { label: "Lessons delivered", value: `${termStats.delivered}/${termStats.lessons}` },
                    { label: "Classes this week", value: String(termStats.weekClasses) },
                    { label: "Assignment average", value: pct(assignmentAverage) },
                  ].map((s) => (
                    <div key={s.label} className="min-w-0">
                      <dt className="truncate text-caption text-muted-foreground">{s.label}</dt>
                      <dd className="text-lg font-semibold tabular-nums text-foreground">{loaded ? s.value : <Skeleton className="my-1 h-5 w-12" />}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            </SectionCard>
        </StaggerItem>
      </Stagger>

      <ScheduleSessionDialog open={scheduleOpen} onOpenChange={setScheduleOpen} />
      <StudentDrawer studentId={drawerId} open={drawerId !== null} onOpenChange={(o) => !o && setDrawerId(null)} />
    </div>
  )
}
