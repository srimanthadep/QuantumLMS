import { sql } from "drizzle-orm"
import type { Db } from "../db/client.js"
import { AppError } from "../errors.js"

/**
 * Google Gemini text generation, server side only: the key never reaches a browser.
 * Models are tried in order; a busy (503) or rate-limited (429) model falls through to the next one.
 */

const API = "https://generativelanguage.googleapis.com/v1beta/models"
// Free-tier friendly defaults. GEMINI_MODELS (comma separated) overrides them.
const DEFAULT_MODELS = ["gemini-flash-lite-latest", "gemini-3.1-flash-lite", "gemini-flash-latest"]

export interface GeminiMessage {
  role: "user" | "model"
  text: string
}

export interface GenerateInput {
  system: string
  /** A single prompt, or a conversation (oldest first). */
  prompt: string | GeminiMessage[]
  temperature?: number
  maxOutputTokens?: number
  /** Ask for JSON back (the caller parses it). */
  json?: boolean
  /** Pictures sent with a single-prompt request (for example, video frames to compare). */
  images?: { mimeType: string; data: Buffer }[]
  timeoutMs?: number
}

export const aiUnavailable = (message: string) => new AppError(503, "ai_unavailable", message)

export function createGemini(apiKey: string | undefined, modelList?: string) {
  const models = modelList?.split(",").map((m) => m.trim()).filter(Boolean) ?? DEFAULT_MODELS

  async function generate(input: GenerateInput): Promise<string> {
    if (!apiKey) throw aiUnavailable("AI features aren't set up on this server yet.")
    const contents = typeof input.prompt === "string"
      ? [{ role: "user", parts: [...(input.images ?? []).map((i) => ({ inlineData: { mimeType: i.mimeType, data: i.data.toString("base64") } })), { text: input.prompt }] }]
      : input.prompt.map((m) => ({ role: m.role, parts: [{ text: m.text }] }))
    const body = JSON.stringify({
      systemInstruction: { parts: [{ text: input.system }] },
      contents,
      generationConfig: {
        temperature: input.temperature ?? 0.7,
        maxOutputTokens: input.maxOutputTokens ?? 1024,
        ...(input.json ? { responseMimeType: "application/json" } : {}),
      },
    })
    let last = "The AI service didn't respond."
    for (const model of models) {
      let res: Response
      try {
        res = await fetch(`${API}/${encodeURIComponent(model)}:generateContent`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
          body,
          signal: AbortSignal.timeout(input.timeoutMs ?? 45_000),
        })
      } catch {
        last = "The AI service took too long to answer. Try again."
        continue
      }
      const data = (await res.json().catch(() => null)) as {
        candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[]
        promptFeedback?: { blockReason?: string }
        error?: { message?: string }
      } | null
      if (res.status === 429 || res.status === 503 || res.status === 404) {
        last = res.status === 429 ? "The AI is getting a lot of requests right now. Try again in a minute." : "The AI service is busy. Try again in a moment."
        continue
      }
      if (!res.ok) throw aiUnavailable(data?.error?.message ? `AI request failed: ${data.error.message}` : "The AI request failed.")
      if (data?.promptFeedback?.blockReason) throw new AppError(422, "ai_blocked", "The AI declined to answer that. Try rephrasing.")
      const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("").trim() ?? ""
      if (text) return text
      last = "The AI returned an empty answer. Try again."
    }
    throw aiUnavailable(last)
  }

  return { generate, configured: Boolean(apiKey) }
}

export type Gemini = ReturnType<typeof createGemini>

/**
 * Per-user request budget, so one person can't spend the shared free quota.
 * shortcut: counts live in this process; with several API servers each allows the budget, so move it to the database or Redis then.
 */
export function rateLimiter(limit: number, windowMs: number) {
  const hits = new Map<string, number[]>()
  return (key: string) => {
    const now = Date.now()
    const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs)
    if (recent.length >= limit) {
      const wait = Math.ceil((windowMs - (now - recent[0])) / 1000)
      throw new AppError(429, "ai_rate_limited", `You've used the AI a lot in the last few minutes. Try again in ${wait} seconds.`)
    }
    recent.push(now)
    hits.set(key, recent)
    if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k)
  }
}

/**
 * Daily request caps for the whole school and for each user, counted in app_state so restarts and other API servers share
 * them. Days are UTC. The user's count is taken first, so someone over their own cap never uses up the school's.
 */
export async function spendDailyBudget(db: Db, userId: string, caps: { total: number; perUser: number }) {
  const day = new Date().toISOString().slice(0, 10)
  const take = async (key: string, cap: number) => (await db.execute(sql`insert into lms.app_state as s (key, value) values (${key}, '1'::jsonb)
    on conflict (key) do update set value = to_jsonb((s.value)::int + 1), updated_at = now() where (s.value)::int < ${cap} returning 1`)).rows.length > 0
  if (!await take(`ai:${day}:user:${userId}`, caps.perUser)) throw new AppError(429, "ai_daily_limit", "You've used today's AI allowance. It resets at midnight UTC.")
  if (!await take(`ai:${day}`, caps.total)) throw new AppError(429, "ai_daily_limit", "The AI has reached today's limit for the whole school. Try again tomorrow.")
}

/** Plain text from an HTML document (lesson notes), for prompts. */
export function htmlToText(html: string, max = 8000) {
  return html
    .replace(/<(script|style|svg|noscript)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
}

/**
 * Accepts only a plain vector drawing: no scripts, event handlers, embedded documents, images or outside links.
 * Covers are shown through <img>, which never runs SVG scripts; this keeps the file safe when opened directly too.
 */
export function safeSvg(raw: string): string | null {
  const svg = /<svg[\s\S]*<\/svg>/i.exec(raw)?.[0]
  if (!svg || svg.length > 80_000) return null
  if (/<(script|foreignObject|image|iframe|object|embed|a|audio|video|animate|set)\b|<!(ENTITY|DOCTYPE)|\son[a-z]+\s*=|javascript:|(?:xlink:)?href\s*=\s*["'](?!#)|url\(\s*["']?(?!#)|@import/i.test(svg)) return null
  return svg.replace(/<svg\b(?![^>]*\bxmlns=)/i, '<svg xmlns="http://www.w3.org/2000/svg"')
}
