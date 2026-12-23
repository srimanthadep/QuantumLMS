import { clsx, type ClassValue } from "clsx"
import { extendTailwindMerge } from "tailwind-merge"

// Teach tailwind-merge the custom type scale so `text-h1` is treated as a
// font size (not a colour) and does not drop `text-foreground`.
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: ["display", "h1", "h2", "h3", "body", "body-lg", "caption"],
    },
  },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

const inrFormatter = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 })

/** Formats rupees as ₹1,23,456. */
export function formatINR(rupees: number): string {
  return inrFormatter.format(rupees)
}

/** One quoted CSV cell. Text starting with = + - @ is defused with a ' so spreadsheet apps don't run it as a formula. */
export function csvCell(value: string | number | null | undefined): string {
  const s = value == null ? "" : String(value)
  return `"${(typeof value === "string" && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`
}

/** "2026-11-04" for the device's local day (the format of SQL dates and <input type="date">). */
export function isoDay(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

/** The calendar day (YYYY-MM-DD) an instant falls on in an IANA timezone (the device's when left out), not in UTC. */
export function dayInZone(iso: string | null | undefined, timeZone = CAMPUS_TZ): string {
  if (!iso) return ""
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ""
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at)
  } catch {
    return at.toISOString().slice(0, 10)
  }
}

/** The last day a batch runs. Its end is often midnight after that day, so look a minute back. */
export function lastDayInZone(iso: string | null | undefined, timeZone: string): string {
  return iso ? dayInZone(new Date(Date.parse(iso) - 60_000).toISOString(), timeZone) : ""
}

/** "just now", "1 min ago", "3 mins ago", "2 hrs ago", "4 days ago". */
export function timeAgo(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return ""
  const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000))
  if (!Number.isFinite(seconds)) return ""
  if (seconds < 45) return "just now"
  const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"} ago`
  if (seconds < 3600) return plural(Math.max(1, Math.round(seconds / 60)), "min")
  if (seconds < 86_400) return plural(Math.round(seconds / 3600), "hr")
  return plural(Math.round(seconds / 86_400), "day")
}

/** A length of time: "45s", "3m 12s", "1h 4m". */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60
  return h ? `${h}h ${m}m` : m ? `${m}m ${s}s` : `${s}s`
}

/**
 * The school's time zone. Times are shown in the zone of the class or batch they belong to, or in this one, never in the
 * viewer's device zone, so the same class reads the same on every screen. Every clock time carries its zone ("IST").
 */
export const CAMPUS_TZ = "Asia/Kolkata"

type Instant = string | number | Date | null | undefined

/** Also reads database-style times ("2026-11-25 11:31:00+00"), which Safari won't parse as they are. */
function toInstant(at: Instant): Date | null {
  if (at === null || at === undefined || at === "") return null
  let d = new Date(at)
  if (Number.isNaN(d.getTime()) && typeof at === "string") d = new Date(at.replace(" ", "T").replace(/([+-]\d{2})$/, "$1:00"))
  return Number.isNaN(d.getTime()) ? null : d
}

function inFormat(at: Instant, timeZone: string | null | undefined, options: Intl.DateTimeFormatOptions): string {
  const d = toInstant(at)
  if (!d) return ""
  const format = (zone: string) => d.toLocaleString("en-IN", { ...options, timeZone: zone }).replace(/\b(am|pm)\b/, (x) => x.toUpperCase())
  try {
    return format(timeZone || CAMPUS_TZ)
  } catch {
    return format(CAMPUS_TZ) // an unknown zone name
  }
}

const CLOCK: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit", hour12: true }

/** "26 Nov 2026", or the parts asked for. */
export const formatDate = (at: Instant, timeZone?: string | null, options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" }) => inFormat(at, timeZone, options)

/** "3:02 PM IST". */
export const formatTime = (at: Instant, timeZone?: string | null) => inFormat(at, timeZone, { ...CLOCK, timeZoneName: "short" })

/** "3:02 PM – 4:30 PM IST". */
export const formatTimeRange = (from: Instant, to: Instant, timeZone?: string | null) => `${inFormat(from, timeZone, CLOCK)} – ${formatTime(to, timeZone)}`

/** "26 Nov 2026, 3:02 PM IST". */
export const formatDateTime = (at: Instant, timeZone?: string | null) => (toInstant(at) ? `${formatDate(at, timeZone)}, ${formatTime(at, timeZone)}` : "")

/** "Thu, 26 Nov, 3:02 PM IST". */
export const formatWeekdayTime = (at: Instant, timeZone?: string | null) => (toInstant(at) ? `${formatDate(at, timeZone, { weekday: "short", day: "numeric", month: "short" })}, ${formatTime(at, timeZone)}` : "")

/** "IST" for a zone name. */
export function zoneLabel(timeZone?: string | null): string {
  return formatTime(Date.now(), timeZone).replace(/^.*?[AP]M\s*/, "")
}

/** A Date whose local fields (getHours, getDate …) read as the clock in the zone. For placing things on a calendar, not for comparing instants. */
export function inZone(at: string | number | Date, timeZone?: string | null): Date {
  return new Date(toZoneInput(at, timeZone))
}

/** The value a date-time field takes ("2026-11-26T15:02") for an instant, as the clock reads in the zone. */
export function toZoneInput(at: Instant, timeZone?: string | null): string {
  const d = toInstant(at)
  if (!d) return ""
  const parts = (zone: string) =>
    Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(d).map((x) => [x.type, x.value]))
  let p: Record<string, string>
  try {
    p = parts(timeZone || CAMPUS_TZ)
  } catch {
    p = parts(CAMPUS_TZ)
  }
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`
}

/** The instant (ISO) a date-time field's value means in the zone. */
export function fromZoneInput(local: string, timeZone?: string | null): string {
  const wall = Date.parse(`${local}Z`)
  const offset = (at: number) => Date.parse(`${toZoneInput(at, timeZone)}Z`) - Math.floor(at / 60_000) * 60_000
  // Twice, because the offset can differ between the first guess and the real instant around a clock change.
  const guess = wall - offset(wall)
  return new Date(wall - offset(guess)).toISOString()
}

/** A lesson's length from its minutes: "45 min", "1 hr 20 min", or "" before it has one. */
export function formatMinutes(minutes: number | null | undefined): string {
  if (!minutes) return ""
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} hr${minutes % 60 ? ` ${minutes % 60} min` : ""}`
}
