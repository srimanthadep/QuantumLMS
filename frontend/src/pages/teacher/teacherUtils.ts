import type { CourseCategoryName } from "@/components/shared/CourseCover"
import { inZone, isoDay } from "@/lib/utils"
import type { BadgeTone } from "@/components/ui"
import type { AttendanceStatus, CalendarEventItem, DoubtItem, LiveAttendanceRecord, LiveSessionItem, StudentItem } from "@/types"

/** "Now" in the teacher demo timeline: Thursday 22 Oct 2026, during the live lab (11:30–13:00). */
// Compatibility names retained for existing views; dates now use the current device clock.
// The clock of the school's time zone, matching the class times shown beside it.
export const DEMO_NOW = inZone(new Date())
export const DEMO_DATE = isoDay(DEMO_NOW)

/** What a class's main button does: a class that is live or due today opens the classroom, anything else opens the schedule. */
export function classAction(s: Pick<LiveSessionItem, "id" | "status" | "scheduledDate">, today = DEMO_DATE) {
  const live = s.status === "Live Now"
  return live || s.scheduledDate === today ? { to: `/live/${s.id}`, label: live ? "Join class" : "Start class" } : { to: "/teacher/live-class", label: "View schedule" }
}

const COURSE_ART: Record<string, CourseCategoryName> = {
  c1: "Generative AI",
  c2: "Python for AI",
  c3: "MLOps",
  c4: "Agentic Systems",
}
export const courseArt = (courseId: string): CourseCategoryName => COURSE_ART[courseId] ?? "Generative AI"

/** "2026-10-22" + "11:30" -> local Date. Safely handles missing/invalid strings. */
export function toDate(iso?: string, time = "00:00"): Date {
  if (!iso || typeof iso !== "string") {
    return new Date(DEMO_NOW)
  }
  const cleanIso = iso.split("T")[0] || ""
  const [y, m, d] = cleanIso.split("-").map(Number)
  
  let h = 0
  let min = 0
  if (time && typeof time === "string") {
    // Check if time is in "11:30 AM" or "11:30:00" format
    const ampmMatch = /(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?/i.exec(time)
    if (ampmMatch) {
      let rawH = Number(ampmMatch[1])
      min = Number(ampmMatch[2]) || 0
      const ampm = ampmMatch[3]?.toUpperCase()
      if (ampm === "PM" && rawH < 12) rawH += 12
      if (ampm === "AM" && rawH === 12) rawH = 0
      h = rawH
    } else {
      const parts = time.split(":").map(Number)
      h = parts[0] || 0
      min = parts[1] || 0
    }
  }

  return new Date(y || new Date().getFullYear(), (m || 1) - 1, d || 1, h, min)
}

export function isoDate(d: Date): string {
  if (!d || isNaN(d.getTime())) return DEMO_DATE
  return isoDay(d)
}

export function addDays(d: Date, n: number): Date {
  const x = new Date(d || DEMO_NOW)
  x.setDate(x.getDate() + n)
  return x
}

/** Monday of the week containing `d`. */
export function startOfWeek(d: Date): Date {
  const base = d && !isNaN(d.getTime()) ? d : DEMO_NOW
  const x = new Date(base.getFullYear(), base.getMonth(), base.getDate())
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7))
  return x
}

export const minutesOf = (t?: string): number => {
  if (!t || typeof t !== "string") return 0
  const ampmMatch = /(\d{1,2}):(\d{2})\s*(AM|PM)?/i.exec(t)
  if (ampmMatch) {
    let h = Number(ampmMatch[1])
    const m = Number(ampmMatch[2]) || 0
    const ampm = ampmMatch[3]?.toUpperCase()
    if (ampm === "PM" && h < 12) h += 12
    if (ampm === "AM" && h === 12) h = 0
    return h * 60 + m
  }
  const [h, m] = t.split(":").map(Number)
  return (h || 0) * 60 + (m || 0)
}

/** "14:30" -> "2:30 PM". */
export function formatTime(t?: string): string {
  if (!t || typeof t !== "string") return "10:00 AM"
  const mins = minutesOf(t)
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`
}

export const formatTimeRange = (a?: string, b?: string) => `${formatTime(a)} – ${formatTime(b)}`

/** "Today", "Tomorrow", "Yesterday", or "Fri, 24 Oct". */
export function dayLabel(iso?: string, now = DEMO_NOW): string {
  if (!iso || typeof iso !== "string") return "Today"
  const targetDate = toDate(iso)
  const nowDate = toDate(isoDate(now))
  const diff = Math.round((targetDate.getTime() - nowDate.getTime()) / 86_400_000)
  if (diff === 0) return "Today"
  if (diff === 1) return "Tomorrow"
  if (diff === -1) return "Yesterday"
  return targetDate.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })
}

export function monthDay(iso?: string): { month: string; day: string } {
  if (!iso || typeof iso !== "string") return { month: "Oct", day: "22" }
  const d = toDate(iso)
  return { month: d.toLocaleDateString("en-US", { month: "short" }), day: String(d.getDate()) }
}

export function greeting(d = DEMO_NOW): string {
  const h = d.getHours()
  if (h < 12) return "Good morning"
  if (h < 17) return "Good afternoon"
  return "Good evening"
}

/** "in 2h 13m" / "47m ago" relative to DEMO_NOW. */
export function relativeTo(iso?: string, time?: string, now = DEMO_NOW): string {
  if (!iso) return "soon"
  const diff = Math.round((toDate(iso, time).getTime() - now.getTime()) / 60_000)
  const abs = Math.abs(diff)
  const text = abs >= 1440 ? `${Math.round(abs / 1440)}d` : abs >= 60 ? `${Math.floor(abs / 60)}h ${abs % 60}m` : `${abs}m`
  return diff >= 0 ? `in ${text}` : `${text} ago`
}

export const average = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0)

/** The rounded mean of the values that exist, or null when none do. */
export function averageOf(xs: (number | null)[]): number | null {
  const known = xs.filter((x): x is number => x !== null)
  return known.length ? Math.round(average(known)) : null
}
/** "84%", or a dash when there is nothing to measure yet. */
export const pct = (v: number | null | undefined) => (v === null || v === undefined ? "–" : `${v}%`)

export const LOW_ATTENDANCE = 80
export const LOW_AVERAGE = 70

/** Why a learner may need help, from their real attendance, scores and missing work. */
export function riskReasons(s: Pick<StudentItem, "attendance" | "average" | "pendingAssignments">): { label: string; tone: "danger" | "warning" | "info" }[] {
  const out: { label: string; tone: "danger" | "warning" | "info" }[] = []
  if (s.attendance !== null && s.attendance < LOW_ATTENDANCE) out.push({ label: `Attendance ${s.attendance}%`, tone: "danger" })
  if (s.average !== null && s.average < LOW_AVERAGE) out.push({ label: `Average ${s.average}%`, tone: "warning" })
  if ((s.pendingAssignments ?? 0) >= 2) out.push({ label: `${s.pendingAssignments} assignments not submitted`, tone: "info" })
  return out
}

export function learnerStatus(attendance: number | null, avg: number | null): StudentItem["status"] {
  if ((attendance !== null && attendance < LOW_ATTENDANCE) || (avg !== null && avg < LOW_AVERAGE)) return "Needs Attention"
  return avg !== null && avg >= 85 ? "Excelling" : "On Track"
}

/** Live, or still to come. A class nobody started or closed stops counting once its end has passed. */
export function isAhead(s: Pick<LiveSessionItem, "status" | "endsAt">, now = Date.now()): boolean {
  if (s.status === "Live Now") return true
  return (s.status === "Upcoming" || s.status === "Scheduled") && (!s.endsAt || Date.parse(s.endsAt) > now)
}

/** The class that is live, or the next one ahead. */
export function nextSession(sessions: LiveSessionItem[], now = Date.now()): LiveSessionItem | undefined {
  const ahead = sessions.filter((s) => isAhead(s, now)).sort((a, b) => `${a.scheduledDate} ${a.startTime}`.localeCompare(`${b.scheduledDate} ${b.startTime}`))
  return ahead.find((s) => s.status === "Live Now") ?? ahead[0]
}

export const STUDENT_STATUS_TONE: Record<StudentItem["status"], BadgeTone> = {
  Excelling: "success",
  "On Track": "info",
  "Needs Attention": "warning",
}

export const SESSION_STATUS_TONE: Record<LiveSessionItem["status"], BadgeTone> = {
  "Live Now": "live",
  Upcoming: "info",
  Scheduled: "info",
  Completed: "neutral",
  Cancelled: "danger",
}

export const DOUBT_PRIORITY_TONE: Record<DoubtItem["priority"], BadgeTone> = { High: "danger", Medium: "warning", Low: "neutral" }
export const DOUBT_STATUS_TONE: Record<DoubtItem["status"], BadgeTone> = { Pending: "warning", "In Progress": "info", Resolved: "success" }

export const EVENT_STYLE: Record<CalendarEventItem["category"], { pill: string; dot: string; tone: BadgeTone }> = {
  Class: { pill: "bg-primary/12 text-primary-text", dot: "bg-primary", tone: "primary" },
  "Office Hours": { pill: "bg-secondary/12 text-secondary-text", dot: "bg-secondary", tone: "neutral" },
  Deadline: { pill: "bg-danger/12 text-danger", dot: "bg-danger", tone: "danger" },
  Quiz: { pill: "bg-warning/14 text-warning", dot: "bg-warning", tone: "warning" },
  Meeting: { pill: "bg-info/12 text-info", dot: "bg-info", tone: "info" },
  Reminder: { pill: "bg-success/12 text-success", dot: "bg-success", tone: "success" },
  /** Campus events on the student calendar. */
  Event: { pill: "bg-foreground/[0.06] text-muted-foreground", dot: "bg-subtle-foreground", tone: "neutral" },
}

/** Live sessions shown as calendar events. */
export function sessionAsEvent(s: LiveSessionItem): CalendarEventItem {
  return {
    id: `session-${s.id}`,
    title: s.title,
    description: s.classNotes,
    startDate: s.scheduledDate,
    startTime: s.startTime,
    endTime: s.endTime,
    category: "Class",
    courseId: s.courseId,
    courseName: s.courseName,
    status: s.status === "Completed" ? "Completed" : "Scheduled",
    isReadOnly: true,
  }
}

export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name

/** Minutes from the start of a session to DEMO_NOW, clamped to the session length. */
export function sessionElapsed(s?: LiveSessionItem, now = DEMO_NOW): { elapsed: number; total: number; pct: number } {
  if (!s) return { elapsed: 0, total: 60, pct: 0 }
  const total = Math.max(1, minutesOf(s.endTime) - minutesOf(s.startTime))
  const startD = toDate(s.scheduledDate, s.startTime)
  const elapsed = Math.max(0, Math.min(total, Math.round((now.getTime() - startD.getTime()) / 60_000)))
  return { elapsed, total, pct: total > 0 ? elapsed / total : 0 }
}

export interface RosterEntry {
  id: string
  studentId: string
  name: string
  roll: string
  avatar?: string
  status: AttendanceStatus
  minutes: number
  handRaises: number
  device?: string
  /** Minutes after the class started that the learner joined. */
  joinedAfter: number
  note?: string
}

/** "10:14 AM" -> minutes since midnight. */
function clockMinutes(t?: string): number | null {
  if (!t || typeof t !== "string") return null
  const m = /(\d{1,2}):(\d{2})\s*(AM|PM)?/i.exec(t)
  if (!m) return null
  const isPM = m[3]?.toUpperCase() === "PM"
  return ((Number(m[1]) % 12) + (isPM ? 12 : 0)) * 60 + Number(m[2])
}

/** Live roster: attendance records joined with the learner records they belong to (names and photos come from the learner). */
export function buildRoster(records?: LiveAttendanceRecord[], students?: StudentItem[]): RosterEntry[] {
  if (!records || !records.length) return []
  const safeStudents = students || []
  const validTimes = records.map((r) => clockMinutes(r?.joinTime)).filter((n): n is number => n !== null)
  const first = validTimes.length ? Math.min(...validTimes) : 0
  return records.map((r) => {
    const s = safeStudents.find((x) => x.id === r.studentId)
    const join = clockMinutes(r.joinTime)
    return {
      id: r.id,
      studentId: r.studentId,
      name: s?.name ?? r.studentName,
      roll: s?.rollNumber ?? r.studentRoll,
      avatar: s?.image || r.studentAvatar,
      status: r.status,
      minutes: r.durationMinutes || 0,
      handRaises: r.handRaisesCount ?? 0,
      device: r.deviceUsed && r.deviceUsed !== "N/A" ? r.deviceUsed : undefined,
      joinedAfter: join === null || !Number.isFinite(first) ? 0 : Math.max(0, join - first),
      note: r.notes,
    }
  })
}

