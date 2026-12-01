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
  Hand,
  ListTodo,
  Play,
  Radio,
  Sparkles,
  Target,
  Zap,
  type LucideIcon,
} from "lucide-react"
import { cn } from "@/lib/utils"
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
} from "@/components/ui"
import AreaChart, { type AreaSeries } from "@/components/charts/AreaChart"
import BarChart from "@/components/charts/BarChart"
import DonutChart from "@/components/charts/DonutChart"
import Sparkline from "@/components/charts/Sparkline"
import Stagger, { StaggerItem } from "@/components/motion/Stagger"
import DateTile from "@/components/student/DateTile"
import RecentPlacementsCard from "@/components/student/RecentPlacementsCard"
import PlacementStories from "@/components/student/PlacementStories"
import Lanyard3D from "@/components/ui/Lanyard3D"
import type { AssignmentData, CourseItem, QuizData, StudentNavPage, TimetableSlot } from "./studentTypes"
import { dueLabel } from "./studentUtils"
import { useStudentData } from "./data/StudentDataProvider"
import { useActivity, useAttendance, useReminders, useTimetable } from "./data/hooks"
import { upcomingSlots } from "./data/schedule"
import { bestStudyWindow, studyAnalytics, studyStreak } from "./data/insights"

interface StudentDashboardProps {
  onNavigate: (page: StudentNavPage, courseId?: string) => void
  onToast: (msg: string) => void
  courses: CourseItem[]
  assignments: AssignmentData[]
  quizzes: QuizData[]
}

type TimeRange = "Week" | "Month"
type Tone = "primary" | "success" | "warning" | "info"

const TONE: Record<Tone, { tile: string; line: string; text: string}> = {
  primary: { tile: "bg-primary-soft text-primary-text", line: "var(--primary-text)", text: "text-primary-text" },
  success: { tile: "bg-success-soft text-success", line: "var(--success)", text: "text-success" },
  warning: { tile: "bg-warning-soft text-warning", line: "var(--warning)", text: "text-warning" },
  info: { tile: "bg-info-soft text-info", line: "var(--info)", text: "text-info" },
}

const CARD_INK = "#0d0d16"

function greeting(): string {
  const hour = new Date().getHours()
  if (hour < 12) return "Good morning"
  if (hour < 17) return "Good afternoon"
  return "Good evening"
}

function isLive(slot: TimetableSlot) {
  return slot.status === "Live Now"
}

function dateForSlot(slot: TimetableSlot): { month: string; day: string } {
  const date = slot.nextStart ?? new Date()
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

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("")
}

interface PriorityItem {
  id: string
  kind: "assignment" | "quiz" | "lesson"
  title: string
  detail: string
  due: string
  route: StudentNavPage
  tone: Tone
}

function StatTile({
  label,
  value,
  detail,
  icon: Icon,
  tone,
  sparkline,
  onClick,
}: {
  label: string
  value: string
  detail: string
  icon: LucideIcon
  tone: Tone
  sparkline?: number[]
  onClick?: () => void
}) {
  const style = TONE[tone]
  return (
    <motion.button
      type="button"
      onClick={onClick}
      whileHover={{ y: -2 }}
      whileTap={{ scale: 0.985 }}
      transition={spring.snappy}
      className="group flex min-w-0 flex-col rounded-2xl border border-border bg-surface px-4 py-3 text-left shadow-[var(--elev-xs)] transition-[border-color,box-shadow] duration-200 hover:border-border-strong/60 hover:shadow-[var(--elev-md)]"
    >
      <span className="flex items-center gap-2 text-[12px] font-medium text-muted-foreground">
        <span className={cn("flex h-6 w-6 shrink-0 items-center justify-center rounded-md", style.tile)}>
          <Icon className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
        <span className="truncate">{label}</span>
      </span>
      <span className="mt-1.5 flex items-end justify-between gap-2">
        <span className="truncate text-[22px] font-semibold leading-none tracking-tight tabular-nums text-foreground">{value}</span>
        {sparkline && sparkline.length > 1 && (
          <Sparkline data={sparkline} stroke={style.line} className="h-5 w-14 shrink-0 opacity-80 transition-transform duration-300 group-hover:scale-105" />
        )}
      </span>
      <span className={cn("mt-1 truncate text-[11.5px] font-medium", style.text)}>{detail}</span>
    </motion.button>
  )
}



/** The card's punched slot, where the clip holds it. */
function Slot() {
  return <span aria-hidden="true" className="absolute left-1/2 top-3 z-10 h-2.5 w-11 -translate-x-1/2 rounded-full bg-black/85 shadow-[inset_0_1px_2px_rgb(0_0_0/0.9)] ring-1 ring-white/15" />
}

/** Fine wavy security-print lines (guilloche), as on banknotes and ID cards. */
const GUILLOCHE = Array.from({ length: 14 }, (_, k) => {
  let d = ""
  for (let x = 0; x <= 220; x += 5) d += `${x ? "L" : "M"}${x} ${(30 + k * 21 + Math.sin(x / 17 + k * 0.55) * 9).toFixed(1)} `
  return d
})

/** Card stock: ink, a coloured glow, guilloche lines and a holographic sheen that follows the pointer. */
function PassArt({ glow }: { glow: string }) {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0">
      <div className="absolute inset-0" style={{ backgroundColor: CARD_INK, backgroundImage: glow }} />
      <svg viewBox="0 0 220 340" preserveAspectRatio="none" className="absolute inset-0 h-full w-full">
        {GUILLOCHE.map((d, i) => (
          <path key={i} d={d} fill="none" stroke="rgb(255 255 255 / 0.055)" strokeWidth="0.7" />
        ))}
      </svg>
      <div
        className="absolute inset-0 mix-blend-screen"
        style={{
          backgroundImage: "linear-gradient(115deg, transparent 30%, rgb(255 120 190 / 0.14) 42%, rgb(255 220 120 / 0.12) 50%, rgb(110 220 255 / 0.14) 58%, transparent 70%)",
          backgroundSize: "260% 100%",
          backgroundPosition: "var(--gx, 50%) 0",
        }}
      />
    </div>
  )
}

/** A gold contact chip, the classic smart-card cue. */
function GoldChip() {
  return (
    <svg aria-hidden="true" width="24" height="18" viewBox="0 0 30 23" className="shrink-0 drop-shadow-[0_1px_1px_rgb(0_0_0/0.5)]">
      <defs>
        <linearGradient id="pass-gold" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fbe7a1" />
          <stop offset="0.5" stopColor="#d4a748" />
          <stop offset="1" stopColor="#9a6f22" />
        </linearGradient>
      </defs>
      <rect x="0.5" y="0.5" width="29" height="22" rx="4.5" fill="url(#pass-gold)" stroke="#7a5518" strokeWidth="0.6" />
      <path d="M0.5 8h9M0.5 15h9M20.5 8h9M20.5 15h9M9.5 0.5v22M20.5 0.5v22M9.5 11.5h11" stroke="#7a5518" strokeWidth="0.7" fill="none" opacity="0.75" />
    </svg>
  )
}

const FOIL = "linear-gradient(115deg, #ff8a5c, #ffd36e, #7cf0c5, #6fa8ff, #c78bff, #ff8a5c)"

function PassFront({ name, avatar, program, rollNumber, since }: { name: string; avatar?: string; program: string; rollNumber: string; since: string }) {
  return (
    <div className="relative flex h-full flex-col items-center px-4 pb-4 pt-8 text-white [&>*]:shrink-0">
      <PassArt glow="radial-gradient(120% 62% at 50% -8%, color-mix(in oklab, var(--primary) 80%, transparent), transparent 70%)" />
      <Slot />
      <div className="relative flex w-full items-center justify-center">
        <span className="flex min-w-0 items-center gap-1.5">
          <img src="/assets/logo.png" alt="" draggable={false} className="h-5 w-auto" />
          <span className="min-w-0 leading-none">
            <span className="block truncate text-[10.5px] font-semibold tracking-wide">Quantum School of AI</span>
            <span className="mt-0.5 block text-[7.5px] font-semibold uppercase tracking-[0.24em] text-white/50">Student pass</span>
          </span>
        </span>
      </div>

      <span
        className="relative mt-5 rounded-full p-[2.5px]"
        style={{ background: "conic-gradient(from 210deg, var(--primary), #ffd36e, var(--secondary), var(--primary))", boxShadow: "0 0 28px -4px color-mix(in oklab, var(--primary) 70%, transparent)" }}
      >
        {avatar ? (
          <img src={avatar} alt="" draggable={false} className="h-[92px] w-[92px] rounded-full object-cover" style={{ boxShadow: `0 0 0 3px ${CARD_INK}` }} />
        ) : (
          <span
            className="flex h-[92px] w-[92px] items-center justify-center rounded-full text-[28px] font-semibold tracking-tight"
            style={{ boxShadow: `0 0 0 3px ${CARD_INK}`, background: "linear-gradient(160deg, #262636, #12121c)" }}
          >
            {initials(name)}
          </span>
        )}
      </span>
      <p className="relative mt-3.5 line-clamp-2 text-center text-[18px] font-semibold leading-tight tracking-tight">{name}</p>
      {program && <p className="relative mt-1 line-clamp-1 w-full text-center text-[10.5px] text-white/55">{program}</p>}

      {/* Holographic foil frame: it shifts with the pointer (--gx comes from the lanyard). */}
      <div className="relative mt-auto w-full rounded-xl p-px" style={{ background: FOIL, backgroundSize: "300% 100%", backgroundPosition: "var(--gx, 50%) 50%" }}>
        <div className="flex items-center gap-2 rounded-[11px] px-2.5 py-2" style={{ backgroundColor: "rgb(13 13 22 / 0.9)" }}>
          <GoldChip />
          <div className="min-w-0 flex-1">
            <p className="text-[7.5px] font-semibold uppercase tracking-[0.18em] text-white/45">Student ID</p>
            <p className="truncate font-mono text-[11px] font-semibold">{rollNumber}</p>
          </div>
          <div className="shrink-0 text-right">
            <p className="text-[7.5px] font-semibold uppercase tracking-[0.18em] text-white/45">Since</p>
            <p className="font-mono text-[11px] font-semibold">{since}</p>
          </div>
        </div>
      </div>
    </div>
  )
}

function PassBack({ stats, next }: { stats: { label: string; value: string; icon: LucideIcon; tint: string }[]; next?: string }) {
  return (
    <div className="relative flex h-full flex-col px-4 pb-4 pt-8 text-white [&>*]:shrink-0">
      <PassArt glow="radial-gradient(120% 65% at 50% 112%, color-mix(in oklab, var(--secondary) 50%, transparent), transparent 70%)" />
      <Slot />
      <div className="relative flex items-center justify-between">
        <div>
          <p className="text-[7.5px] font-semibold uppercase tracking-[0.24em] text-white/50">Learning pass</p>
          <p className="mt-0.5 text-[15px] font-semibold tracking-tight">Your week so far</p>
        </div>
        <img src="/assets/logo.png" alt="" draggable={false} className="h-5 w-auto opacity-90" />
      </div>
      <div className="relative mt-3 grid grid-cols-2 gap-1.5">
        {stats.map(({ label, value, icon: Icon, tint }) => (
          <div key={label} className="rounded-xl bg-white/[0.06] p-2 ring-1 ring-white/10 backdrop-blur-sm">
            <Icon className={cn("h-3.5 w-3.5", tint)} aria-hidden="true" />
            <p className="mt-1 text-[18px] font-semibold leading-none tabular-nums">{value}</p>
            <p className="mt-1 truncate text-[10px] text-white/55">{label}</p>
          </div>
        ))}
      </div>
      <div className="relative mt-auto rounded-xl p-px" style={{ background: FOIL, backgroundSize: "300% 100%", backgroundPosition: "var(--gx, 50%) 50%" }}>
        <div className="rounded-[11px] px-3 py-2" style={{ backgroundColor: "rgb(13 13 22 / 0.9)" }}>
          <p className="text-[7.5px] font-semibold uppercase tracking-[0.18em] text-white/45">Next class</p>
          <p className="mt-0.5 line-clamp-2 text-[11.5px] font-medium leading-snug">{next ?? "Nothing scheduled"}</p>
        </div>
      </div>
    </div>
  )
}

export default function StudentDashboardPage({ onNavigate, onToast, courses, assignments, quizzes }: StudentDashboardProps) {
  const { user } = useSession()
  const data = useStudentData()
  const firstName = user.name.split(" ")[0]
  const today = new Date(data.now).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })
  const [range, setRange] = useState<TimeRange>("Week")
  const [view, setView] = useState<"Hours" | "Rhythm">("Hours")
  const completed = useMemo(() => new Set(doneIds(data.profile.ui_state)), [data.profile.ui_state])
  const reminders = useReminders()
  const timetable = useTimetable()
  const attendanceRes = useAttendance()
  const activity = useActivity()
  const attendance = attendanceRes.data
  const attendancePct = attendance?.overallPercentage ?? 0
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
    return { modulesComplete, modulesTotal, averageProgress }
  }, [enrolled])
  const activityRows = useMemo(() => activity.data ?? [], [activity.data])
  const chart = useMemo(() => studyAnalytics(activityRows, range, data.now), [activityRows, range, data.now])
  const week = useMemo(() => studyAnalytics(activityRows, "Week", data.now), [activityRows, data.now])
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
    const lesson =
      activeCourse && activeCourse.status === "In Progress"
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
  const nextSlot = upcoming.find(isLive) ?? upcoming[0]
  const completedItems = priorityItems.filter((item) => completed.has(item.id)).length
  const openItems = priorityItems.length - completedItems
  const nextPriority = priorityItems.find((p) => !completed.has(p.id))
  const focusScore = Math.min(98, Math.round(metrics.averageProgress * 0.45 + attendancePct * 0.35 + Math.max(0, 100 - openItems * 8) * 0.2))
  const remainingModules = Math.max(0, metrics.modulesTotal - metrics.modulesComplete - inProgress.length)
  const activitySeries: AreaSeries[] = [
    { name: "Focused study", values: chart.focus, color: "var(--primary)" },
    { name: "Daily goal", values: chart.goal, color: "#0EA5E9", dashed: true },
  ]
  const rollNumber = data.profile.roll_number || user.id.slice(0, 8).toUpperCase()
  const since = new Date(data.profile.created_at || data.now).getFullYear().toString()
  const program = [data.profile.program, data.profile.batch && `Batch ${data.profile.batch}`].filter(Boolean).join(" · ")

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
  const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" })

  return (
    <div className="relative flex w-full min-w-0 flex-col gap-6">
      {/* Top: greeting, hero and signals on the left; the student's pass hangs on the right. */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_232px]">
        <div className="min-w-0">
          <PageHeader
            title={`${greeting()}, ${firstName}`}
            className="mb-5 gap-3"
            actions={
              <Button variant="outline" leftIcon={<CalendarDays aria-hidden="true" />} onClick={() => onNavigate("Schedule")}>
                View schedule
              </Button>
            }
          >
            <div className="flex min-w-0 items-center gap-2 text-[12.5px] font-medium [&>span]:shrink-0">
              <span className="inline-flex items-center gap-1.5 px-1 text-primary-text">
                <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
                {today}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-2.5 py-1 text-foreground shadow-[var(--elev-xs)]">
                <Flame className="h-3.5 w-3.5 text-warning" aria-hidden="true" />
                {streak ? `${streak}-day streak` : "Start a streak today"}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-2.5 py-1 text-foreground shadow-[var(--elev-xs)]">
                <Target className="h-3.5 w-3.5 text-success" aria-hidden="true" />
                Focus score {focusScore}
              </span>
              {nextSlot && (
                <button
                  type="button"
                  onClick={() => onNavigate(isLive(nextSlot) ? "Live Class" : "Schedule")}
                  className={cn(
                    "inline-flex min-w-0 items-center gap-1.5 rounded-full border px-2.5 py-1 shadow-[var(--elev-xs)] transition-colors",
                    isLive(nextSlot) ? "border-danger/30 bg-danger-soft text-danger" : "border-border bg-surface text-foreground hover:bg-surface-2",
                  )}
                >
                  {isLive(nextSlot) ? <Radio className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : <Clock className="h-3.5 w-3.5 shrink-0 text-info" aria-hidden="true" />}
                  <span className="truncate">
                    {isLive(nextSlot) ? "Live now" : "Next class"}: {nextSlot.courseName}
                  </span>
                </button>
              )}
            </div>
          </PageHeader>

          <Stagger className="flex flex-col gap-5" stagger={0.06}>
            <StaggerItem>
              <section
                aria-label="Continue learning"
                className="relative isolate overflow-hidden rounded-[22px] text-white shadow-[0_30px_60px_-30px_rgb(9_9_11/0.65)] ring-1 ring-white/10"
                style={{ backgroundColor: "#0c0c14" }}
              >
                <div aria-hidden="true" className="pointer-events-none absolute -left-24 -top-32 -z-10 h-80 w-80 rounded-full opacity-60 blur-3xl" style={{ background: "var(--primary)" }} />
                <div aria-hidden="true" className="pointer-events-none absolute -bottom-44 left-1/3 -z-10 h-80 w-96 rounded-full opacity-25 blur-3xl" style={{ background: "var(--secondary)" }} />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 -z-10 [background-image:linear-gradient(rgb(255_255_255/0.05)_1px,transparent_1px),linear-gradient(90deg,rgb(255_255_255/0.05)_1px,transparent_1px)] [background-size:32px_32px] [mask-image:radial-gradient(ellipse_70%_90%_at_100%_0%,black,transparent)]"
                />

                <div className="grid gap-5 p-5 md:grid-cols-[minmax(0,1fr)_minmax(0,180px)] md:items-center">
                  <div className="min-w-0">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-white/85">
                      <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                      Continue learning
                    </span>
                    <p className="mt-3 truncate text-sm font-medium text-white/60">{activeCourse ? activeCourse.title : "No course in progress"}</p>
                    <h2 className="mt-0.5 line-clamp-1 text-[20px] font-semibold leading-tight tracking-tight sm:text-[22px]">
                      {activeCourse ? activeCourse.lastWatched || activeCourse.title : "Choose a course to begin"}
                    </h2>

                    <div className="mt-3.5 max-w-md">
                      <div className="mb-2 flex items-baseline justify-between gap-3 text-xs text-white/65">
                        <span className="truncate">
                          {activeCourse ? `${activeCourse.completedModules} of ${activeCourse.totalModules} modules done` : "Progress appears once you start"}
                        </span>
                        <span className="font-semibold tabular-nums text-white">{activeCourse?.progress ?? 0}%</span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                        <motion.div
                          className="h-full rounded-full"
                          style={{ originX: 0, background: "linear-gradient(90deg, var(--primary), color-mix(in oklab, var(--primary) 35%, white))" }}
                          initial={{ scaleX: 0 }}
                          animate={{ scaleX: (activeCourse?.progress ?? 0) / 100 }}
                          transition={{ duration: 0.9, ease: ease.out, delay: 0.2 }}
                        />
                      </div>
                    </div>

                    <div className="mt-4 flex flex-wrap items-center gap-2.5">
                      <Button
                        variant="ghost"
                        rightIcon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
                        onClick={() => activeCourse && openCourse(activeCourse)}
                        disabled={!activeCourse}
                        className="rounded-xl bg-white px-5 font-semibold text-[#0c0c14] shadow-[0_8px_20px_-6px_rgb(0_0_0/0.5)] hover:bg-white/90 hover:text-[#0c0c14] active:scale-[0.98]"
                      >
                        Resume learning
                      </Button>
                      <Button
                        variant="ghost"
                        leftIcon={<Sparkles className="h-4 w-4" aria-hidden="true" />}
                        onClick={() => onNavigate("My Notes")}
                        className="rounded-xl border border-white/20 bg-white/5 px-4 font-semibold text-white hover:bg-white/15 hover:text-white active:scale-[0.98]"
                      >
                        Study notes
                      </Button>
                    </div>
                  </div>

                  {/* Course cover: a second, larger target for the same action (hidden from screen readers). */}
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-hidden="true"
                    disabled={!activeCourse}
                    onClick={() => activeCourse && openCourse(activeCourse)}
                    className="group relative hidden aspect-video w-full overflow-hidden rounded-2xl ring-1 ring-white/15 md:block"
                  >
                    {activeCourse?.image ? (
                      <img src={activeCourse.image} alt="" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105" />
                    ) : (
                      <span className="block h-full w-full" style={{ background: "var(--gradient-primary)" }} />
                    )}
                    <span className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/10 to-transparent" />
                    <span className="absolute left-1/2 top-1/2 flex h-10 w-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-[#0c0c14] shadow-lg transition-transform duration-200 group-hover:scale-110">
                      <Play className="h-4 w-4 translate-x-px fill-current" />
                    </span>
                    {activeCourse?.instructor && <span className="absolute bottom-2.5 left-3 right-3 truncate text-left text-[11px] font-medium text-white/85">with {activeCourse.instructor}</span>}
                  </button>
                </div>
              </section>
            </StaggerItem>

            <StaggerItem>
              <div className="grid grid-cols-2 gap-3 2xl:grid-cols-4" aria-label="Learning signals">
                <StatTile
                  label="Study this week"
                  value={`${week.total}h`}
                  detail={week.change}
                  icon={Activity}
                  tone={week.total >= week.previous ? "primary" : "warning"}
                  sparkline={week.focus}
                  onClick={() => scrollTo("learning-analytics")}
                />
                <StatTile
                  label="Course mastery"
                  value={`${metrics.averageProgress}%`}
                  detail={`${metrics.modulesComplete} of ${metrics.modulesTotal} modules`}
                  icon={GraduationCap}
                  tone="success"
                  sparkline={enrolled.map((course) => course.progress)}
                  onClick={() => onNavigate("My Courses")}
                />
                <StatTile
                  label="Session join clicks"
                  value={attendance ? `${attendance.overallPercentage}%` : "–"}
                  detail={
                    attendance
                      ? attendance.totalClasses
                        ? `${attendance.attendedClasses} of ${attendance.totalClasses - attendance.excusedClasses} classes (presence unverified)`
                        : "No classes recorded yet"
                      : "Loading…"
                  }
                  icon={CheckCircle2}
                  tone="info"
                  sparkline={attendance && attendance.subjects.length > 1 ? attendance.subjects.map((s) => s.percentage) : undefined}
                  onClick={() => onNavigate("Attendance")}
                />
                <StatTile
                  label="Priority queue"
                  value={`${openItems} ${openItems === 1 ? "task" : "tasks"}`}
                  detail={nextPriority ? (nextPriority.kind === "lesson" ? nextPriority.due : dueLabel(nextPriority.due)) : "All clear"}
                  icon={ListTodo}
                  tone={openItems > 0 ? "warning" : "success"}
                  onClick={() => onNavigate("Assessments")}
                />
              </div>
            </StaggerItem>
          </Stagger>
        </div>

        {/* The student's pass on a lanyard, hanging from the top bar. */}
        <div className="relative hidden xl:block">
          <Lanyard3D
            className="absolute inset-x-0 -top-6 bottom-0 z-20"
            width={216}
            height={322}
            label={`Student pass for ${user.name}. Press Enter to flip it, arrow keys to swing it.`}
            logoSrc="/assets/logo.png"
            front={<PassFront name={user.name || firstName} avatar={user.avatar} program={program} rollNumber={rollNumber} since={since} />}
            back={
              <PassBack
                stats={[
                  { label: "Day streak", value: String(streak), icon: Flame, tint: "text-amber-300" },
                  { label: "Focus score", value: String(focusScore), icon: Target, tint: "text-emerald-300" },
                  { label: "Study hours", value: `${week.total}h`, icon: Clock, tint: "text-sky-300" },
                  { label: "Modules done", value: `${metrics.modulesComplete}/${metrics.modulesTotal}`, icon: GraduationCap, tint: "text-violet-300" },
                ]}
                next={nextSlot ? `${nextSlot.courseName} · ${nextSlot.time}` : undefined}
              />
            }
          />
          <p className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1.5 text-caption text-subtle-foreground">
            <Hand className="h-3.5 w-3.5" aria-hidden="true" />
            Drag to swing · click to flip
          </p>
        </div>
      </div>

      <Stagger className="flex flex-col gap-6" stagger={0.06} inView>
        <StaggerItem>
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.55fr)_minmax(340px,1fr)]">
            <Card id="learning-analytics" className="min-w-0 scroll-mt-5 overflow-hidden rounded-2xl">
              <CardHeader className="gap-4 pb-3 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <CardTitle className="text-base font-semibold">Learning momentum</CardTitle>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {view === "Hours" ? "Focused study time compared with your daily target." : "How steady you were. Consistency beats one long session."}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <SegmentedControl
                    size="sm"
                    aria-label="Learning momentum view"
                    options={[
                      { value: "Hours" as const, label: "Hours" },
                      { value: "Rhythm" as const, label: "Rhythm" },
                    ]}
                    value={view}
                    onChange={setView}
                  />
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
                </div>
              </CardHeader>
              <CardContent>
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div key={`${view}-${range}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6, transition: transition.fast }} transition={transition.base}>
                    {view === "Hours" ? (
                      <AreaChart
                        labels={chart.labels}
                        series={activitySeries}
                        height={230}
                        yMin={0}
                        yMax={chart.yMax}
                        formatValue={(value) => `${value}h`}
                        label={`${range} focused study time and learning goals`}
                      />
                    ) : (
                      <BarChart data={chart.bars} height={230} colorScheme="score" formatValue={(value) => `${value}%`} label={`${range} learning rhythm score`} />
                    )}
                  </motion.div>
                </AnimatePresence>
                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border/60 pt-2.5 text-xs text-muted-foreground">
                  {view === "Hours" ? (
                    <>
                      <span className="flex items-center gap-1.5 font-medium">
                        <span className="h-2 w-2 rounded-full bg-primary" aria-hidden="true" /> Focused study
                      </span>
                      <span className="flex items-center gap-1.5 font-medium">
                        <span className="h-2 w-2 rounded-full bg-[#0EA5E9]" aria-hidden="true" /> Daily goal
                      </span>
                    </>
                  ) : (
                    <span className="flex items-center gap-1.5 font-medium">
                      <Flame className="h-3.5 w-3.5 text-warning" aria-hidden="true" /> {streak ? `${streak}-day streak` : "No streak yet"}
                    </span>
                  )}
                  <span className={cn("ml-auto text-xs font-semibold", chart.total >= chart.previous ? "text-success" : "text-warning")}>{chart.change}</span>
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5 rounded-xl bg-surface-2/70 px-3 py-2.5">
                  <span className="flex min-w-0 items-start gap-2 text-xs text-muted-foreground">
                    <Zap className="mt-px h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
                    {studyWindow ? `Your strongest study window is ${studyWindow.label}.` : "Complete a few lessons to find your best study window."}
                  </span>
                  <Button variant={focusReminder ? "secondary" : "outline"} size="sm" aria-pressed={focusReminder} onClick={toggleFocusReminder}>
                    {focusReminder ? "Focus reminder on" : "Set focus reminder"}
                  </Button>
                </div>
              </CardContent>
            </Card>

            <div className="min-h-[298px] min-w-0">
              <RecentPlacementsCard onNavigate={onNavigate} maxItems={5} className="h-full rounded-2xl" />
            </div>
          </div>
        </StaggerItem>

        <StaggerItem>
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <Card className="rounded-2xl">
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <CardTitle className="text-base font-semibold">Mastery map</CardTitle>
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
                    { label: "Complete", value: metrics.modulesComplete, color: "var(--success)" },
                    { label: "In progress", value: inProgress.length, color: "var(--primary)" },
                    { label: "To unlock", value: remainingModules, color: "var(--border-strong)" },
                  ].filter((segment) => segment.value > 0)}
                  center={
                    <>
                      <span className="text-2xl font-bold tabular-nums text-foreground">{metrics.averageProgress}%</span>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">mastery</span>
                    </>
                  }
                  formatValue={(value) => `${value} modules`}
                />
                <div className="mt-4 grid gap-1 border-t border-border/60 pt-3">
                  {enrolled.slice(0, 3).map((course) => (
                    <button
                      key={course.id}
                      type="button"
                      onClick={() => openCourse(course)}
                      className="group flex items-center gap-3 rounded-xl px-2 py-2 text-left transition-colors hover:bg-surface-2"
                    >
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary-text">
                        <BookOpen className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-semibold text-foreground">{course.title}</span>
                          <span className="shrink-0 text-xs font-medium tabular-nums text-muted-foreground">{course.progress}%</span>
                        </span>
                        <span className="mt-1.5 block h-1 w-full overflow-hidden rounded-full bg-border">
                          <span className="block h-full rounded-full bg-primary" style={{ width: `${course.progress}%` }} />
                        </span>
                      </span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-subtle-foreground transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card className="min-w-0 rounded-2xl">
              <CardHeader className="flex-row items-start justify-between gap-3 pb-3">
                <div className="min-w-0">
                  <CardTitle className="text-base font-semibold">Upcoming classes</CardTitle>
                  <p className="mt-1 text-xs text-muted-foreground">Join live or set a reminder.</p>
                </div>
                <Button variant="link" size="sm" onClick={() => onNavigate("Schedule")}>
                  Schedule
                </Button>
              </CardHeader>
              <CardContent>
                <div>
                  <div className="flex flex-col gap-2">
                    {timetable.loading && [0, 1].map((i) => <Skeleton key={i} className="h-[58px]" />)}
                    {timetable.error && <p className="text-sm text-muted-foreground">{"Your timetable didn't load."} {timetable.error.message}</p>}
                    {timetable.week && upcoming.length === 0 && <p className="text-sm text-muted-foreground">No classes scheduled.</p>}
                    {upcoming.map((slot) => {
                      const live = isLive(slot)
                      const date = dateForSlot(slot)
                      const reminded = reminders.has("slot", slot.id)
                      return (
                        <div key={slot.id} className={cn("flex items-center gap-3 rounded-xl border p-2.5", live ? "border-danger/30 bg-danger-soft" : "border-border bg-surface")}>
                          <DateTile month={live ? "Live" : date.month} day={live ? "Now" : date.day} tone={live ? "live" : "default"} size="sm" />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold text-foreground" title={slot.courseName}>
                              {slot.courseName}
                            </p>
                            <p className="truncate text-caption text-muted-foreground">
                              {slot.time} · {slot.room}
                            </p>
                          </div>
                          {live ? (
                            <Button size="sm" leftIcon={<Radio aria-hidden="true" />} onClick={() => onNavigate("Live Class")}>
                              Join
                            </Button>
                          ) : (
                            <motion.div whileTap={{ scale: 0.92 }} transition={spring.snappy}>
                              <Button
                                variant={reminded ? "secondary" : "ghost"}
                                size="icon-sm"
                                aria-label={reminded ? `Remove reminder for ${slot.courseName}` : `Set reminder for ${slot.courseName}`}
                                aria-pressed={reminded}
                                onClick={() => toggleReminder(slot)}
                              >
                                <AnimatePresence mode="wait" initial={false}>
                                  <motion.span
                                    key={reminded ? "on" : "off"}
                                    initial={{ rotate: -20, opacity: 0 }}
                                    animate={{ rotate: 0, opacity: 1 }}
                                    exit={{ rotate: 20, opacity: 0 }}
                                    transition={transition.fast}
                                    className="flex"
                                  >
                                    {reminded ? <BellRing className="text-primary-text" aria-hidden="true" /> : <Bell aria-hidden="true" />}
                                  </motion.span>
                                </AnimatePresence>
                              </Button>
                            </motion.div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </StaggerItem>

        <StaggerItem>
          <PlacementStories onNavigate={onNavigate} />
        </StaggerItem>
      </Stagger>
    </div>
  )
}
