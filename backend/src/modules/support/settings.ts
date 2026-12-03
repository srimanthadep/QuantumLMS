import { eq } from "drizzle-orm"
import { z } from "zod"
import type { Tx } from "../../db/client.js"
import { app_state } from "../../db/schema.js"
import { timezoneSchema } from "../../live/calendar.js"
import { localParts } from "../../lib/time.js"

const KEY = "support_settings"
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a time such as 09:00")

export const supportSettingsSchema = z.object({
  desk_name: z.string().trim().min(2).max(120),
  contact_email: z.string().trim().email().max(200),
  timezone: timezoneSchema,
  opens_at: hhmm,
  closes_at: hhmm,
  /** Off: learners can't start a chat and are pointed to tickets. */
  live_chat_enabled: z.boolean(),
  /** First-response targets the dashboard measures against. */
  urgent_target_minutes: z.number().int().min(1).max(1440),
  high_target_hours: z.number().int().min(1).max(168),
  /** Sent automatically when a learner starts a chat during opening hours ({student_name} is replaced). */
  welcome_message: z.string().trim().max(1000),
  /** Sent instead outside opening hours. */
  away_message: z.string().trim().max(1000),
})
export type SupportSettings = z.infer<typeof supportSettingsSchema>

export const DEFAULT_SUPPORT_SETTINGS: SupportSettings = {
  desk_name: "Quantum School of AI Support",
  contact_email: "support@quantumschool.ai",
  timezone: "Asia/Kolkata",
  opens_at: "09:00",
  closes_at: "21:00",
  live_chat_enabled: true,
  urgent_target_minutes: 15,
  high_target_hours: 2,
  welcome_message: "Hi {student_name}! Thanks for reaching out. A support agent will reply here shortly.",
  away_message: "Hi {student_name}! Our team is offline right now. We'll reply here when we're back, or you can open a ticket.",
}

export async function supportSettings(db: Tx): Promise<SupportSettings> {
  const [row] = await db.select().from(app_state).where(eq(app_state.key, KEY))
  const saved = supportSettingsSchema.partial().safeParse(row?.value ?? {})
  return { ...DEFAULT_SUPPORT_SETTINGS, ...(saved.success ? saved.data : {}) }
}

export async function saveSupportSettings(db: Tx, value: SupportSettings) {
  await db.insert(app_state).values({ key: KEY, value }).onConflictDoUpdate({ target: app_state.key, set: { value, updated_at: new Date() } })
  return value
}

/** Whether the desk is open at this instant, in its own timezone. Hours that pass midnight (22:00–06:00) work too. */
export function deskOpen(s: SupportSettings, at = new Date()) {
  const p = localParts(at, s.timezone)
  const now = p.hh * 60 + p.mm
  const [oh, om] = s.opens_at.split(":").map(Number)
  const [ch, cm] = s.closes_at.split(":").map(Number)
  const open = oh * 60 + om, close = ch * 60 + cm
  return open <= close ? now >= open && now < close : now >= open || now < close
}
