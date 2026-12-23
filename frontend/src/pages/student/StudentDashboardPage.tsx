import { useMemo, useState } from "react"
import { AnimatePresence, motion } from "framer-motion"
import {
  Activity,
  ArrowRight,
  Bell,
  BellRing,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  Clock,
  Flame,
  GraduationCap,
  ListTodo,
  Radio,
  Sparkles,
  Target,
  Timer,
  Zap,
  type LucideIcon,
} from "lucide-react"
import { cn, formatDate, formatTimeRange, inZone } from "@/lib/utils"
import { ease, spring, transition } from "@/lib/motion"
import { useSession } from "@/app/session"
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  PageHeader,
  SegmentedControl,
  Skeleton,
  SkeletonCard,
} from "@/components/ui"
import AreaChart, { type AreaSeries } from "@/components/charts/AreaChart"
import BarChart from "@/components/charts/BarChart"
import DonutChart from "@/components/charts/DonutChart"
import Sparkline from "@/components/charts/Sparkline"
import Stagger, { StaggerItem } from "@/components/motion/Stagger"
import { useJoinClass } from "@/components/live/useJoinClass"
import Reveal from "@/components/motion/Reveal"
import DateTile from "@/components/student/DateTile"
import RecentPlacementsCard from "@/components/student/RecentPlacementsCard"
import PlacementStories from "@/components/student/PlacementStories"
import SwingingLanyardBadge from "@/components/ui/SwingingLanyardBadge"
import type { AssignmentData, CourseItem, QuizData, StudentNavPage, TimetableSlot } from "./studentTypes"
import { dueLabel } from "./studentUtils"
import { useStudentData } from "./data/StudentDataProvider"
import { useActivity, useAttendance, useReminders, useTimetable } from "./data/hooks"
import { upcomingSlots } from "./data/schedule"
import { joinOpenNow } from "./data/classAlerts"
import { bestStudyWindow, studyAnalytics, studyStreak } from "./data/insights"

interface StudentDashboardProps {
  onNavigate: (page: StudentNavPage, courseId?: string) => void
  onToast: (msg: string) => void
  courses: CourseItem[]
  assignments: AssignmentData[]
  quizzes: QuizData[]
}

type TimeRange = "Week" | "Month"
type MetricTone = "primary" | "success" | "warning" | "info"

const METRIC_TONE: Record<MetricTone, { tile: string; line: string; text: string }> = {
  primary: { tile: "bg-primary-soft text-primary-text ring-primary-border", line: "var(--primary-text)", text: "text-primary-text" },
  success: { tile: "bg-success-soft text-success ring-success/20", line: "var(--success)", text: "text-success" },
  warning: { tile: "bg-warning-soft text-warning ring-warning/20", line: "var(--warning)", text: "text-warning" },
  info: { tile: "bg-info-soft text-info ring-info/20", line: "var(--info)", text: "text-info" },
}

function greeting(): string {
  const hour = inZone(new Date()).getHours()
  if (hour < 12) return "Good morning"
  if (hour < 17) return "Good afternoon"
  return "Good evening"
}

function toHours(duration: string): number {
  const value = Number.parseFloat(duration)
  return Number.isFinite(value) ? value : 0
}

function isLive(slot: TimetableSlot) {
  return slot.status === "Live Now"
}

function dateForSlot(slot: TimetableSlot): { month: string; day: string } {
  const date = inZone(slot.nextStart ?? new Date(), slot.timezone)
  return {
    month: date.toLocaleDateString("en-US", { month: "short" }),
    day: String(date.getDate()),
  }
}

/** Ids of priority items the student ticked off (kept in profile.ui_state). */
function doneIds(uiState: unknown): string[] {
  const v = uiState && typeof uiState === "object" && !Array.isArray(uiState) ? (uiState as Record<string, unknown>).dashboard_done : undefined
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []
}

interface PriorityItem {
  id: string
  kind: "assignment" | "quiz" | "lesson"
  title: string
  detail: string
  due: string
  route: StudentNavPage
  tone: MetricTone
}

function MetricTile({
  label,
  value,
  detail,
  badgeText,
  badgeTone = "neutral",
  icon: Icon,
  tone,
  sparkline,
  onClick,
}: {
  label: string
  /** Null while it loads: shows a placeholder instead of a zero. */
  value: string | null
  detail: string
  badgeText?: string
  badgeTone?: "success" | "warning" | "info" | "neutral"
  icon: LucideIcon
  tone: MetricTone
  sparkline?: number[]
  onClick?: () => void
}) {
  const style = METRIC_TONE[tone]
  return (
    <motion.button
      type="button"
      onClick={onClick}
      whileHover={{ y: -3 }}
      whileTap={{ scale: 0.985 }}
      transition={spring.snappy}
      className="kpi-glow group relative flex min-h-[142px] w-full flex-col justify-between overflow-hidden rounded-[14px] border border-border/80 bg-surface p-4 sm:p-5 text-left shadow-[var(--elev-xs)] transition-[border-color,box-shadow] duration-200 hover:border-border-strong/70 hover:shadow-[var(--elev-md)]"
    >
      <div className="flex items-center justify-between gap-3">
        <span className="text-[13px] font-semibold text-muted-foreground">{label}</span>
        <span className={cn("flex h-8 w-8 items-center justify-center rounded-lg ring-1 ring-inset", style.tile)}>
          <Icon className="h-4 w-4" aria-hidden="true" />
        </span>
      </div>

      <div className="my-1">
        <p className="truncate text-[30px] max-sm:text-[24px] font-bold leading-none tracking-tight text-foreground">{value ?? <Skeleton className="h-[30px] w-20" />}</p>
      </div>

      <div className="flex items-center justify-between gap-2 pt-1 border-t border-border/50 max-sm:flex-col max-sm:items-start max-sm:gap-1">
        <p className={cn("max-w-full truncate text-xs font-medium", style.text)}>{value === null ? "Loading…" : detail}</p>
        {value !== null && badgeText && (
          <Badge
            size="sm"
            tone={badgeTone}
            className="text-[10px] px-1.5 py-0 h-4.5 shrink-0 font-medium"
          >
            {badgeText}
          </Badge>
        )}
        {sparkline && (
          <Sparkline
            data={sparkline}
            stroke={style.line}
            className="h-6 w-16 shrink-0 opacity-80 max-sm:hidden transition-transform duration-300 group-hover:scale-105"
          />
        )}
      </div>
    </motion.button>
  )
}

function ChartLabel({ icon: Icon, label, value, detail, tone }: { icon: LucideIcon; label: string; value: string | null; detail: string; tone: MetricTone }) {
  return (
    <div className="flex items-center gap-3">
      <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-md ring-1 ring-inset", METRIC_TONE[tone].tile)}>
        <Icon className="h-4 w-4" aria-hidden="true" />
      </span>
      <div className="min-w-0">
        <div className="text-lg font-semibold tabular-nums text-foreground">{value ?? <Skeleton className="my-1 h-5 w-12" />}</div>
        <p className="truncate text-caption text-muted-foreground">{label} · {detail}</p>
      </div>
    </div>
  )
}

export default function StudentDashboardPage({ onNavigate, onToast, courses, assignments, quizzes }: StudentDashboardProps) {
  const { user } = useSession()
  const data = useStudentData()
  const firstName = user.name.split(" ")[0]
  const today = formatDate(data.now, null, { weekday: "long", day: "numeric", month: "long" })
  const [range, setRange] = useState<TimeRange>("Week")
  const completed = useMemo(() => new Set(doneIds(data.profile.ui_state)), [data.profile.ui_state])
  const reminders = useReminders()
  const timetable = useTimetable()
  const attendanceRes = useAttendance()
  const activity = useActivity()
  const attendance = attendanceRes.data
  const attendancePct = attendance?.overallPercentage ?? 0
  // Study numbers stay blank until the records arrive, so they never flash 0. A failed load shows them as they were before.
  const activityReady = Boolean(activity.data) || Boolean(activity.error)
  const scoreReady = Boolean(attendance) || Boolean(attendanceRes.error)
  const { join, joining } = useJoinClass()
  const [activeCourseId, setActiveCourseId] = useState<string>(() => courses.find((course) => course.status === "In Progress")?.id ?? courses[0]?.id ?? "")

  const inProgress = useMemo(() => courses.filter((course) => course.status === "In Progress"), [courses])
  const activeCourse = useMemo(
    () => courses.find((course) => course.id === activeCourseId) ?? inProgress[0] ?? courses[0],
    [courses, activeCourseId, inProgress],
  )
  const enrolled = useMemo(() => courses.filter((course) => course.status !== "Catalog"), [courses])
  const metrics = useMemo(() => {
    const modulesComplete = enrolled.reduce((sum, course) => sum + course.completedModules, 0)
    const modulesTotal = enrolled.reduce((sum, course) => sum + course.totalModules, 0)
    const averageProgress = modulesTotal ? Math.round((modulesComplete / modulesTotal) * 100) : 0
    const contentHours = enrolled.reduce((sum, course) => sum + toHours(course.duration), 0)
    return { modulesComplete, modulesTotal, averageProgress, contentHours }
  }, [enrolled])
  const activityRows = useMemo(() => activity.data ?? [], [activity.data])
  const chart = useMemo(() => studyAnalytics(activityRows, range, data.now), [activityRows, range, data.now])
  const streak = useMemo(() => studyStreak(activityRows, data.now), [activityRows, data.now])
  const studyWindow = useMemo(() => bestStudyWindow(Object.values(data.raw.progress)), [data.raw.progress])
  const currentLessonId = activeCourseId ? data.view.curriculum[activeCourseId]?.flatMap((m) => m.lessons).find((l) => l.status === "In Progress")?.id : undefined
  const focusReminder = (data.profile.ui_state as Record<string, unknown> | null)?.focus_reminder === true
  const overdue = assignments.filter((a) => a.status === "Pending" && a.dueAt && Date.parse(a.dueAt) < data.now).length

  const priorityItems = useMemo<PriorityItem[]>(() => {
    const pendingAssignments = assignments
      .filter((assignment) => assignment.status === "Pending")
      .slice(0, 2)
      .map((assignment) => ({
        id: `assignment-${assignment.id}`,
        kind: "assignment" as const,
        title: assignment.title,
        detail: assignment.course,
        due: assignment.dueDate,
        route: "Assignments" as StudentNavPage,
        tone: assignment.priority === "High" ? ("warning" as const) : ("info" as const),
      }))
    const activeQuizzes = quizzes
      .filter((quiz) => quiz.status === "Active")
      .slice(0, 1)
      .map((quiz) => ({
        id: `quiz-${quiz.id}`,
        kind: "quiz" as const,
        title: quiz.title,
        detail: `${quiz.questionCount} questions · ${quiz.durationMinutes} min`,
        due: quiz.dueDate,
        route: "Quizzes" as StudentNavPage,
        tone: "primary" as const,
      }))
    const lesson = activeCourse && activeCourse.status === "In Progress"
      ? [
          {
            id: `lesson-${currentLessonId ?? activeCourse.id}`,
            kind: "lesson" as const,
            title: activeCourse.lastWatched,
            detail: activeCourse.title,
            due: "Continue today",
            route: "Course Details" as StudentNavPage,
            tone: "success" as const,
          },
        ]
      : []
    return [...pendingAssignments, ...activeQuizzes, ...lesson].slice(0, 4)
  }, [assignments, quizzes, activeCourse, currentLessonId])

  const upcoming = useMemo(() => upcomingSlots(timetable.week?.slots ?? [], 3), [timetable.week])
  const joinable = timetable.data?.find((s) => joinOpenNow(s, data.now))
  const liveSession = upcoming.find(isLive) ?? upcoming[0]
  const completedItems = priorityItems.filter((item) => completed.has(item.id)).length
  const nextPriority = priorityItems.find((p) => !completed.has(p.id))
  const focusScore = Math.min(98, Math.round(metrics.averageProgress * 0.45 + attendancePct * 0.35 + Math.max(0, 100 - (priorityItems.length - completedItems) * 8) * 0.2))
  const completedModules = metrics.modulesComplete
  const activeModules = inProgress.length
  const remainingModules = Math.max(0, metrics.modulesTotal - completedModules - activeModules)
  const activitySeries: AreaSeries[] = [
    { name: "Focused study", values: chart.focus, color: "#F97316" },
    { name: "Daily goal", values: chart.goal, color: "#0EA5E9", dashed: true },
  ]

  const openCourse = (course: CourseItem) => {
    setActiveCourseId(course.id)
    onNavigate("Course Details", course.id)
  }
  const saveUiState = (patch: Record<string, unknown>) => {
    const current = (data.profile.ui_state && typeof data.profile.ui_state === "object" && !Array.isArray(data.profile.ui_state) ? data.profile.ui_state : {}) as Record<string, unknown>
    return data.updateProfile({ ui_state: { ...current, ...patch } as never })
  }
  const toggleReminder = (slot: TimetableSlot) => {
    reminders
      .toggle("slot", slot.id)
      .then((on) => on && onToast(`Reminder set for ${slot.courseName}, 15 minutes before it starts`))
      .catch((e: Error) => onToast(`Couldn't save the reminder: ${e.message}`))
  }
  const toggleFocusReminder = () => {
    const on = !focusReminder
    saveUiState({ focus_reminder: on })
      .then(() => onToast(on ? `A focus-session reminder is set for ${studyWindow?.start ?? "7 PM"}` : "Focus reminder turned off"))
      .catch((e: Error) => onToast(`Couldn't save: ${e.message}`))
  }

  return (
    <div className="relative flex w-full min-w-0 flex-col">
      {/* Interactive Swinging Lanyard Badge hanging from the top border line on the left, unclipped across full width */}
      <div className="hidden lg:block pointer-events-none absolute -left-3 xl:-left-4 -right-3 xl:-right-4 -top-5 sm:-top-5 lg:-top-6 z-20 h-[500px] xl:h-[520px]">
        <SwingingLanyardBadge
          size={188}
          ropeLength={27}
          anchorX={92}
          anchorY={0}
          strapSpread={105}
          strapWidth={32}
          stretch={350}
          strapColor="var(--primary)"
          image={{
            src: user.avatar || "/assets/logo.png",
            alt: firstName,
          }}
          name={user?.name || firstName}
          style={{ width: "100%", height: "100%" }}
        />
      </div>

      <PageHeader
        title={`${greeting()}, ${firstName}`}
        description="Your learning command center for the day ahead."
        className="relative z-10 lg:pl-[164px] xl:pl-[176px]"
        actions={
          <Button variant="outline" leftIcon={<CalendarDays aria-hidden="true" />} onClick={() => onNavigate("Schedule")}>
            View schedule
          </Button>
        }
      />

      <Stagger className="flex flex-col gap-5" stagger={0.055}>
        {joinable && (
          <StaggerItem>
            <div className="lg:pl-[164px] xl:pl-[176px]">
              <section aria-label="Class to join now" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-danger/30 bg-danger-soft px-4 py-3 sm:px-5">
                <div className="min-w-0">
                  <p className="flex min-w-0 items-center gap-2 text-sm font-semibold text-foreground">
                    <Badge tone="live" dot size="sm" className="shrink-0">
                      {joinable.status === "Live" ? "Live" : "Joining open"}
                    </Badge>
                    <span className="truncate">{joinable.title}</span>
                  </p>
                  <p className="mt-0.5 truncate text-caption text-muted-foreground">
                    {joinable.batch_name} · {formatTimeRange(joinable.starts_at, joinable.ends_at, joinable.timezone)}
                  </p>
                </div>
                <Button leftIcon={<Radio aria-hidden="true" />} loading={joining === joinable.id} onClick={() => void join(joinable)}>
                  Join now
                </Button>
              </section>
            </div>
          </StaggerItem>
        )}

        {/* The dashboard's one focal surface: the active learning command center on the right, clearing the lanyard on the left. */}
        <StaggerItem>
          <div className="lg:pl-[164px] xl:pl-[176px]">
            {/* bg-ink-950 sits under the gradient: it marks the card as always dark, so its pale text isn't inverted in dark mode. */}
            <section
              className="relative isolate overflow-hidden rounded-2xl border border-[#2B7AE4]/35 bg-ink-950 shadow-[0_14px_34px_-10px_rgba(3,49,108,0.45)] [contain:paint] transform-gpu"
              style={{
                backgroundImage: "linear-gradient(90deg, #03316C 0%, #00326F 40%, #0E58B5 76%, #0B6FDE 100%)",
              }}
              aria-label="Learning command center"
            >
              {/* Crisp geometric angled line pattern on the right half matching the workshop banner aesthetic */}
              <svg
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 -z-10 h-full w-full opacity-90 [mask-image:linear-gradient(90deg,transparent_22%,black_68%)]"
              >
                <defs>
                  <pattern id="learning-live-geo" width="64" height="64" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                    <path
                      d="M 0 32 L 32 32 L 32 0 M 32 64 L 32 32 L 64 32 M 16 16 L 48 16 L 48 48"
                      fill="none"
                      stroke="rgba(255,255,255,0.085)"
                      strokeWidth="1.25"
                    />
                  </pattern>
                </defs>
                <rect width="100%" height="100%" fill="url(#learning-live-geo)" />
              </svg>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -right-16 -top-20 -z-10 h-64 w-64 rounded-full bg-[#3898FF]/25 blur-3xl"
              />

              <div className="grid gap-6 p-5 sm:p-6 lg:grid-cols-[minmax(0,1fr)_200px] lg:p-7 xl:gap-8">
                <div className="flex min-w-0 flex-col">
                  {/* Eyebrow: what this card is, and today's date */}
                  <div className="flex items-center justify-between gap-3 text-xs font-medium text-blue-100/80">
                    <span className="inline-flex items-center gap-1.5 font-semibold uppercase tracking-[0.12em] text-sky-200">
                      <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                      Continue learning
                    </span>
                    <span className="hidden sm:inline-flex items-center gap-1.5">
                      <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
                      {today}
                    </span>
                  </div>

                  <p className="mt-4 truncate text-sm font-medium text-blue-100/80">
                    {activeCourse ? activeCourse.title : "No course in progress"}
                  </p>
                  <h2 className="mt-1 line-clamp-2 text-xl font-bold leading-snug tracking-tight text-white xl:text-2xl">
                    {activeCourse ? (activeCourse.lastWatched || activeCourse.title) : "Choose a course to begin"}
                  </h2>

                  {/* Progress with its own labels */}
                  <div className="mt-5 max-w-md">
                    <div className="mb-2 flex items-baseline justify-between text-xs text-blue-100/80">
                      <span>
                        {activeCourse
                          ? `${activeCourse.completedModules} of ${activeCourse.totalModules} modules done`
                          : "Progress appears once you start"}
                      </span>
                      <span className="font-semibold tabular-nums text-white">{activeCourse?.progress ?? 0}%</span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-white/15">
                      <motion.div
                        className="h-full rounded-full bg-gradient-to-r from-sky-300 to-white"
                        initial={{ scaleX: 0 }}
                        animate={{ scaleX: (activeCourse?.progress ?? 0) / 100 }}
                        style={{ originX: 0 }}
                        transition={{ duration: 0.9, ease: ease.out, delay: 0.2 }}
                      />
                    </div>
                  </div>

                  <div className="mt-6 flex flex-wrap items-center gap-2.5">
                    <Button
                      variant="ghost"
                      rightIcon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
                      onClick={() => activeCourse && openCourse(activeCourse)}
                      disabled={!activeCourse}
                      className="rounded-xl bg-white px-5 font-semibold text-[#03265A] shadow-[0_8px_20px_-6px_rgba(0,0,0,0.35)] hover:bg-white/90 hover:text-[#03265A] active:scale-[0.98]"
                    >
                      Resume learning
                    </Button>
                    <Button
                      variant="ghost"
                      leftIcon={<Sparkles className="h-4 w-4" aria-hidden="true" />}
                      onClick={() => onNavigate("My Notes")}
                      className="rounded-xl border border-white/25 bg-white/5 px-4 font-semibold text-white hover:bg-white/15 hover:text-white active:scale-[0.98]"
                    >
                      Study notes
                    </Button>
                  </div>
                </div>

                {/* Only the stats the tiles below do not already show (hours and tasks live there). */}
                <div className="grid grid-cols-2 lg:grid-cols-1 self-center overflow-hidden rounded-2xl border border-white/15 bg-black/20">
                  {[
                    { label: "Focus score", value: scoreReady ? String(focusScore) : null, icon: Target, tint: "text-emerald-300" },
                    { label: "Day streak", value: activityReady ? String(streak) : null, icon: Flame, tint: "text-amber-300" },
                  ].map(({ label, value, icon: Icon, tint }, i) => (
                    <div
                      key={label}
                      className={cn("px-5 py-4", i === 0 && "border-r border-white/10 lg:border-r-0 lg:border-b")}
                    >
                      <div className="flex items-center gap-1.5 text-xs font-medium text-blue-100/80">
                        <Icon className={cn("h-3.5 w-3.5 shrink-0", tint)} aria-hidden="true" />
                        <span className="truncate">{label}</span>
                      </div>
                      <div className="mt-1.5 text-2xl font-bold leading-none tracking-tight tabular-nums text-white">{value ?? <Skeleton className="h-6 w-10 bg-white/15" />}</div>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          </div>
        </StaggerItem>

        {/* Signals & Placements Overview Grid */}
        <StaggerItem>
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_340px] 2xl:grid-cols-[minmax(0,1fr)_360px] items-start">
            {/* Left Column: Standardized KPI Cards in a balanced 2x2 Grid */}
            <div className="grid grid-cols-2 gap-3 sm:gap-3.5 sm:grid-cols-2 min-w-0" aria-label="Learning signals">
              <MetricTile
                label="Learning momentum"
                value={activityReady ? `${chart.total}h` : null}
                detail={chart.change}
                badgeText={chart.total >= chart.previous ? "On track" : "Needs attention"}
                badgeTone={chart.total >= chart.previous ? "success" : "warning"}
                icon={Activity}
                tone={chart.total >= chart.previous ? "primary" : "warning"}
                sparkline={chart.focus}
                onClick={() => document.getElementById("learning-analytics")?.scrollIntoView({ behavior: "smooth", block: "start" })}
              />
              <MetricTile
                label="Course mastery"
                value={`${metrics.averageProgress}%`}
                detail={`${metrics.modulesComplete}/${metrics.modulesTotal} modules completed`}
                badgeText="On track"
                badgeTone="success"
                icon={GraduationCap}
                tone="success"
                sparkline={enrolled.map((course) => course.progress)}
                onClick={() => onNavigate("My Courses")}
              />
              <MetricTile
                label="Session join clicks"
                value={attendance ? `${attendance.overallPercentage}%` : "–"}
                detail={attendance ? (attendance.totalClasses ? `${attendance.attendedClasses} of ${attendance.totalClasses - attendance.excusedClasses} ended classes with a join click (presence unverified)` : "No classes recorded yet") : "Loading…"}
                badgeText="Clicks only"
                badgeTone={attendance && attendance.overallPercentage >= 85 ? "info" : "neutral"}
                icon={CheckCircle2}
                tone="info"
                sparkline={attendance && attendance.subjects.length > 1 ? attendance.subjects.map((s) => s.percentage) : undefined}
                onClick={() => onNavigate("Attendance")}
              />
              <MetricTile
                label="Priority queue"
                value={`${priorityItems.length - completedItems} ${priorityItems.length - completedItems === 1 ? "task" : "tasks"}`}
                detail={nextPriority ? (nextPriority.kind === "lesson" ? nextPriority.due : dueLabel(nextPriority.due)) : "All clear"}
                badgeText={priorityItems.length - completedItems > 0 ? "Pending" : "Cleared"}
                badgeTone={priorityItems.length - completedItems > 0 ? "warning" : "success"}
                icon={ListTodo}
                tone={priorityItems.length - completedItems > 0 ? "warning" : "success"}
                onClick={() => onNavigate("Assessments")}
              />
            </div>

            {/* Right Column: Recent Placements Marquee Block */}
            <div className="min-w-0">
              <RecentPlacementsCard onNavigate={onNavigate} maxItems={5} />
            </div>
          </div>
        </StaggerItem>

        <StaggerItem>
          <div id="learning-analytics" className="grid scroll-mt-5 grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.45fr)_minmax(320px,0.8fr)]">
            <Card className="min-w-0 overflow-hidden rounded-[14px] border border-border">
              <CardHeader className="gap-4 sm:flex-row sm:items-start sm:justify-between pb-3">
                <div>
                  <CardTitle className="text-base font-bold">Learning momentum</CardTitle>
                  <p className="mt-1 text-xs text-muted-foreground">Focused study time compared with your daily target.</p>
                </div>
                <SegmentedControl
                  size="sm"
                  aria-label="Learning momentum range"
                  options={[
                    { value: "Week" as TimeRange, label: "7 days" },
                    { value: "Month" as TimeRange, label: "4 weeks" },
                  ]}
                  value={range}
                  onChange={setRange}
                />
              </CardHeader>
              <CardContent>
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={range}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6, transition: transition.fast }}
                    transition={transition.base}
                  >
                    <div className="mb-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                      <ChartLabel icon={Clock} label="Focused study" value={activityReady ? `${chart.total}h` : null} detail={range === "Week" ? "last 7 days" : "last 4 weeks"} tone="primary" />
                      <ChartLabel icon={Target} label="Goal completion" value={activityReady ? `${Math.round((chart.total / chart.target) * 100)}%` : null} detail={`of ${chart.target}h target`} tone="success" />
                      <ChartLabel icon={Zap} label="Best session" value={activityReady ? `${chart.best.hours}h` : null} detail={chart.best.hours ? chart.best.label : "none yet"} tone="info" />
                    </div>
                    <AreaChart
                      labels={chart.labels}
                      series={activitySeries}
                      height={220}
                      yMin={0}
                      yMax={chart.yMax}
                      formatValue={(value) => `${value}h`}
                      label={`${range} focused study time and learning goals`}
                    />
                  </motion.div>
                </AnimatePresence>
                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border/60 pt-2.5 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1.5 font-medium">
                    <span className="h-2 w-2 rounded-full bg-primary" aria-hidden="true" /> Focused study
                  </span>
                  <span className="flex items-center gap-1.5 font-medium">
                    <span className="h-2 w-2 rounded-full bg-[#0EA5E9]" aria-hidden="true" /> Daily goal
                  </span>
                  <span className={cn("ml-auto font-semibold text-xs", chart.total >= chart.previous ? "text-success" : "text-amber-500")}>
                    {activityReady ? chart.change : ""}
                  </span>
                </div>
              </CardContent>
            </Card>

            <Card className="rounded-[14px] border border-border">
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <CardTitle className="text-base font-bold">Mastery map</CardTitle>
                    <p className="mt-1 text-xs text-muted-foreground">Your course portfolio at a glance.</p>
                  </div>
                  <Badge tone={overdue ? "warning" : "success"}>{overdue ? `${overdue} overdue` : "On track"}</Badge>
                </div>
              </CardHeader>
              <CardContent>
                <DonutChart
                  size={128}
                  thickness={14}
                  data={[
                    { label: "Complete", value: completedModules, color: "var(--success)" },
                    { label: "In progress", value: activeModules, color: "var(--primary)" },
                    { label: "To unlock", value: remainingModules, color: "var(--border-strong)" },
                  ].filter((segment) => segment.value > 0)}
                  center={
                    <>
                      <span className="text-2xl font-bold tabular-nums text-foreground">{metrics.averageProgress}%</span>
                      <span className="text-[10px] uppercase font-bold tracking-wider text-muted-foreground">mastery</span>
                    </>
                  }
                  formatValue={(value) => `${value} modules`}
                />
                <div className="mt-4 grid gap-2 border-t border-border/60 pt-3">
                  {enrolled.slice(0, 3).map((course) => (
                    <button
                      key={course.id}
                      type="button"
                      onClick={() => openCourse(course)}
                      className="group flex items-center justify-between gap-3 rounded-lg border border-border/50 bg-surface-2/40 px-3 py-2 text-left transition-all hover:bg-surface-2 hover:border-border"
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-primary-soft text-primary font-bold text-xs">
                          <BookOpen className="h-3.5 w-3.5" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="block truncate text-xs font-semibold text-foreground">{course.title}</span>
                            <span className="shrink-0 text-xs font-medium tabular-nums text-muted-foreground">
                              {course.progress >= 100 ? "100%" : `${course.progress}%`}
                            </span>
                          </div>
                          <div className="mt-1 h-1.5 w-full max-w-[140px] overflow-hidden rounded-full bg-border">
                            <div className="h-full rounded-full bg-primary" style={{ width: `${course.progress}%` }} />
                          </div>
                        </div>
                      </div>
                      <span className="text-xs font-semibold text-primary hover:underline flex items-center gap-0.5 shrink-0">
                        {course.progress >= 100 ? "Certificate" : "Resume"} <ChevronRight className="h-3 w-3" />
                      </span>
                    </button>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>
        </StaggerItem>

        {/* Placement Stories Reel */}
        <StaggerItem>
          <PlacementStories onNavigate={onNavigate} />
        </StaggerItem>

        <StaggerItem>
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <Reveal>
              <Card className="h-full">
                <CardHeader className="gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <CardTitle>Weekly learning rhythm</CardTitle>
                    <p className="mt-1 text-sm text-muted-foreground">Consistency matters more than one long study session.</p>
                  </div>
                  <Badge tone={streak ? "success" : "neutral"}>
                    <Flame className="h-3 w-3" aria-hidden="true" /> {!activityReady ? "Loading streak…" : streak ? `${streak}-day streak` : "Start a streak today"}
                  </Badge>
                </CardHeader>
                <CardContent>
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.div key={range} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6, transition: transition.fast }} transition={transition.base}>
                      <BarChart data={chart.bars} height={172} colorScheme="score" formatValue={(value) => `${value}%`} label={`${range} learning rhythm score`} />
                    </motion.div>
                  </AnimatePresence>
                  <div className="mt-4 flex items-center justify-between rounded-md border border-border bg-surface-2 px-3 py-2.5">
                    <span className="flex items-center gap-2 text-sm text-muted-foreground">
                      <Zap className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
                      {studyWindow ? `Your strongest study window is ${studyWindow.label}.` : "Complete a few lessons to find your best study window."}
                    </span>
                    <Button variant={focusReminder ? "secondary" : "ghost"} size="sm" aria-pressed={focusReminder} onClick={toggleFocusReminder}>
                      {focusReminder ? "Focus reminder on" : "Set focus reminder"}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </Reveal>

            <Reveal delay={0.06}>
              <Card className="h-full">
                <CardHeader className="flex-row items-center justify-between gap-3">
                  <div>
                    <CardTitle>Next on your calendar</CardTitle>
                    <p className="mt-1 text-sm text-muted-foreground">Classes and study commitments coming up.</p>
                  </div>
                  <Button variant="link" size="sm" onClick={() => onNavigate("Schedule")}>Open schedule</Button>
                </CardHeader>
                <CardContent className="flex flex-col gap-2">
                  {timetable.loading && [0, 1, 2].map((i) => <SkeletonCard key={i} className="h-[62px]" />)}
                  {timetable.error && <p className="text-sm text-muted-foreground">Your timetable didn't load. {timetable.error.message}</p>}
                  {timetable.week && upcoming.length === 0 && <p className="text-sm text-muted-foreground">No classes scheduled.</p>}
                  {upcoming.map((slot, index) => {
                    const live = isLive(slot)
                    const row = timetable.data?.find((s) => s.id === slot.id)
                    const canJoin = row && joinOpenNow(row, data.now)
                    const date = dateForSlot(slot)
                    const reminded = reminders.has("slot", slot.id)
                    return (
                      <motion.div
                        key={slot.id}
                        initial={{ opacity: 0, x: 8 }}
                        whileInView={{ opacity: 1, x: 0 }}
                        viewport={{ once: true }}
                        transition={{ ...transition.base, delay: index * 0.05 }}
                        className={cn("flex items-center gap-3 rounded-lg border p-3", live ? "border-danger/30 bg-danger-soft" : "border-border bg-surface")}
                      >
                        <DateTile month={live ? "Live" : date.month} day={live ? "Now" : date.day} tone={live ? "live" : "default"} size="sm" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <p className="truncate text-sm font-semibold text-foreground">{slot.courseName}</p>
                            {live && (
                              <Badge tone="live" dot size="sm">
                                Live
                              </Badge>
                            )}
                          </div>
                          <p className="truncate text-caption text-muted-foreground">{slot.time} · {slot.room}</p>
                        </div>
                        {canJoin ? (
                          <Button size="sm" leftIcon={<Radio aria-hidden="true" />} loading={joining === row.id} onClick={() => void join(row)}>
                            Join now
                          </Button>
                        ) : (
                          <motion.div whileTap={{ scale: 0.92 }} transition={spring.snappy}>
                            <Button
                              variant={reminded ? "secondary" : "outline"}
                              size="icon-sm"
                              aria-label={reminded ? `Remove reminder for ${slot.courseName}` : `Set reminder for ${slot.courseName}`}
                              aria-pressed={reminded}
                              onClick={() => toggleReminder(slot)}
                            >
                              <AnimatePresence mode="wait" initial={false}>
                                <motion.span key={reminded ? "on" : "off"} initial={{ rotate: -20, opacity: 0 }} animate={{ rotate: 0, opacity: 1 }} exit={{ rotate: 20, opacity: 0 }} transition={transition.fast} className="flex">
                                  {reminded ? <BellRing className="text-primary-text" aria-hidden="true" /> : <Bell aria-hidden="true" />}
                                </motion.span>
                              </AnimatePresence>
                            </Button>
                          </motion.div>
                        )}
                      </motion.div>
                    )
                  })}
                  {liveSession && (
                    <div className="mt-2 flex items-center justify-between gap-3 border-t border-border pt-3">
                      <span className="flex min-w-0 items-center gap-2 text-caption text-muted-foreground">
                        <Timer className="h-3.5 w-3.5 shrink-0 text-primary-text" aria-hidden="true" />
                        <span className="truncate">Up next: {liveSession.courseName}</span>
                      </span>
                      <Button variant="ghost" size="sm" rightIcon={<ArrowRight aria-hidden="true" />} onClick={() => onNavigate("Schedule")}>
                        Details
                      </Button>
                    </div>
                  )}
                </CardContent>
              </Card>
            </Reveal>
          </div>
        </StaggerItem>
      </Stagger>
    </div>
  )
}
