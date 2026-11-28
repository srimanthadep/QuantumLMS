import { readFile, stat } from "node:fs/promises"
import path from "node:path"
import type { Config } from "../config.js"
import { createGemini } from "../ai/gemini.js"
import { runProcess } from "./processor.js"

/**
 * A professional course cover from the course's own video.
 * 1. Eight candidate stills spread over the video (the first and last few percent are skipped: title cards and end screens).
 *    ffmpeg's `thumbnail` filter picks the most typical of the next 24 frames, which avoids blurry transition frames.
 * 2. Black screens, white flashes and flat frames are dropped; the rest are ranked by detail (JPEG size) and colour.
 * 3. When AI is set up, Gemini looks at the top four, picks the best and plans the edit for it: where the subject is (for the
 *    crop) and how to grade it. Without AI, the top-ranked still gets a balanced default grade.
 * 4. ffmpeg applies the edit: a 16:9 crop framed on the subject, light noise reduction, exposure and contrast, colour and
 *    warmth, sharpening and a soft vignette, delivered at 1600x900.
 * The edit only adjusts light and colour and reframes; it never repaints the picture, so real people look like themselves.
 */
export async function pickCoverFrame(config: Config, input: string, duration: number, dir: string, signal?: AbortSignal): Promise<Buffer | null> {
  const count = 8
  const candidates: { file: string; score: number }[] = []
  for (let i = 0; i < count; i++) {
    const at = duration * (0.08 + (0.84 * i) / (count - 1))
    const file = path.join(dir, `cover-${i}.jpg`)
    try {
      await runProcess(config.MEDIA_FFMPEG, ["-nostdin", "-y", "-v", "error", "-ss", at.toFixed(2), "-i", input,
        "-vf", "thumbnail=24", "-frames:v", "1", "-q:v", "2", file], signal)
      const stats = await runProcess(config.MEDIA_FFMPEG, ["-nostdin", "-v", "error", "-i", file, "-vf", "signalstats,metadata=print:file=-", "-f", "null", "-"], signal)
      // Mean brightness misleads (a lightboard or dark-theme lecture is mostly black on purpose), so look at the extremes:
      // nothing bright at all is a black screen, nothing dark at all is a white flash.
      const brightest = Number(/YMAX=([\d.]+)/.exec(stats)?.[1] ?? 255)
      const darkest = Number(/YMIN=([\d.]+)/.exec(stats)?.[1] ?? 0)
      const colour = Number(/SATAVG=([\d.]+)/.exec(stats)?.[1] ?? 0)
      const bytes = (await stat(file)).size
      if (brightest < 60 || darkest > 200 || bytes < 10_000) continue // black screen, white flash, or a flat single colour
      candidates.push({ file, score: bytes * (1 + Math.min(colour, 80) / 100) })
    } catch {
      // A seek past a damaged part of the file: skip this candidate.
    }
  }
  if (!candidates.length) return null
  candidates.sort((a, b) => b.score - a.score)
  const top = candidates.slice(0, 4)
  const plan = await aiPlan(config, top.map((c) => c.file), signal)
  const chosen = top[plan.frame]?.file ?? top[0].file
  const out = path.join(dir, "cover-final.jpg")
  await runProcess(config.MEDIA_FFMPEG, ["-nostdin", "-y", "-v", "error", "-i", chosen, "-vf", editFilters(await frameSize(config, chosen), plan), "-frames:v", "1", "-q:v", "2", out], signal)
  return readFile(out)
}

/** How to edit the chosen still. Every number is clamped to a tasteful range before ffmpeg sees it. */
export interface EditPlan {
  frame: number
  /** The main subject as fractions of the frame (0 to 1); the crop keeps it in view. */
  subject: { x: number; y: number; w: number; h: number }
  brightness: number
  contrast: number
  saturation: number
  gamma: number
  /** Negative is cooler, positive warmer. */
  warmth: number
  sharpen: number
}

/** A balanced grade for when AI is unavailable: a little more contrast, colour and crispness. */
export const DEFAULT_PLAN: EditPlan = { frame: 0, subject: { x: 0, y: 0, w: 1, h: 1 }, brightness: 0.01, contrast: 1.08, saturation: 1.12, gamma: 1, warmth: 0.05, sharpen: 0.8 }

const clamp = (v: unknown, lo: number, hi: number, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback)

/** Keeps the AI's suggestions inside safe ranges, so a bad answer can only produce a mild edit. */
export function sanitizePlan(raw: unknown, frames: number): EditPlan {
  const p = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>
  // Gemini's native box format: [ymin, xmin, ymax, xmax] on a 0-1000 scale. Anything else means "no subject found".
  const box = Array.isArray(p.box_2d) && p.box_2d.length === 4 && p.box_2d.every((n) => typeof n === "number" && Number.isFinite(n)) ? (p.box_2d as number[]).map((n) => Math.min(1000, Math.max(0, n)) / 1000) : null
  const [top, left, bottom, right] = box ?? [0, 0, 1, 1]
  const subject = bottom - top >= 0.05 && right - left >= 0.05 ? { x: left, y: top, w: right - left, h: bottom - top } : DEFAULT_PLAN.subject
  return {
    frame: Math.round(clamp(Number(p.frame) - 1, 0, frames - 1, 0)),
    subject,
    brightness: clamp(p.brightness, -0.08, 0.1, DEFAULT_PLAN.brightness),
    contrast: clamp(p.contrast, 0.95, 1.3, DEFAULT_PLAN.contrast),
    saturation: clamp(p.saturation, 0.9, 1.4, DEFAULT_PLAN.saturation),
    gamma: clamp(p.gamma, 0.85, 1.25, DEFAULT_PLAN.gamma),
    warmth: clamp(p.warmth, -0.2, 0.25, DEFAULT_PLAN.warmth),
    sharpen: clamp(p.sharpen, 0.3, 1.4, DEFAULT_PLAN.sharpen),
  }
}

/** The ffmpeg filter chain for a plan on a W x H still. */
export function editFilters({ width: W, height: H }: { width: number; height: number }, plan: EditPlan): string {
  // A 16:9 crop as large as the frame allows, tightened by at most 1.25x (stills from video can't take more) when the
  // subject is small. It's centred on the subject across, and keeps headroom above the subject's top (a person's head).
  const baseH = Math.min(H, (W * 9) / 16)
  const subjectH = plan.subject.h * H
  const cropH = Math.max(baseH * 0.8, Math.min(baseH, subjectH / 0.8))
  const cropW = (cropH * 16) / 9
  const cx = (plan.subject.x + plan.subject.w / 2) * W
  const top = plan.subject.y * H - cropH * 0.1
  const even = (n: number) => Math.max(0, Math.floor(n / 2) * 2)
  const x = even(Math.min(W - cropW, Math.max(0, cx - cropW / 2)))
  const y = even(Math.min(H - cropH, Math.max(0, top)))
  const w = Math.min(even(cropW), W - x), h = Math.min(even(cropH), H - y)
  const warm = plan.warmth
  return [
    `crop=${w}:${h}:${x}:${y}`,
    "scale=1600:900:flags=lanczos",
    "hqdn3d=1.2:1.2:4:4",
    `eq=brightness=${plan.brightness.toFixed(3)}:contrast=${plan.contrast.toFixed(3)}:saturation=${plan.saturation.toFixed(3)}:gamma=${plan.gamma.toFixed(3)}`,
    `colorbalance=rs=${(warm * 0.25).toFixed(3)}:bs=${(-warm * 0.25).toFixed(3)}:rm=${(warm * 0.12).toFixed(3)}:bm=${(-warm * 0.12).toFixed(3)}`,
    `unsharp=5:5:${plan.sharpen.toFixed(2)}:5:5:0`,
    "vignette=angle=PI/7",
  ].join(",")
}

async function frameSize(config: Config, file: string) {
  const probe = JSON.parse(await runProcess(config.MEDIA_FFPROBE, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "json", file]))
  const s = probe.streams?.[0] ?? {}
  return { width: Number(s.width) || 1280, height: Number(s.height) || 720 }
}

/** The AI picks the best of the stills and plans its edit; the default plan when AI is unavailable or answers badly. */
async function aiPlan(config: Config, files: string[], signal?: AbortSignal): Promise<EditPlan> {
  if (!config.GEMINI_API_KEY || signal?.aborted) return DEFAULT_PLAN
  try {
    const ai = createGemini(config.GEMINI_API_KEY, config.GEMINI_MODELS)
    const images = await Promise.all(files.map(async (f) => ({ mimeType: "image/jpeg", data: await readFile(f) })))
    const answer = await ai.generate({
      system: "You are a senior photo editor who makes course cover images for a premium online learning platform, in the style of Coursera and edX.",
      prompt: `These are ${files.length} stills from one course video, in order (frame 1 to ${files.length}).
1. Pick the frame that makes the best cover: sharp, clearly showing the subject (the instructor, the demo, or the key visual), attractive, not mostly text, not mid-blink or mid-motion.
2. Plan a natural, professional edit for that frame. Keep it believable: lift a dull or dark image, give flat footage more contrast and colour, keep skin tones natural, and keep intentionally dark backgrounds (lightboards, dark-theme screens) dark.
Reply with JSON only:
{"frame": <1-${files.length}>, "box_2d": [ymin, xmin, ymax, xmax], "brightness": <-0.08 to 0.1>, "contrast": <0.95 to 1.3>, "saturation": <0.9 to 1.4>, "gamma": <0.85 to 1.25>, "warmth": <-0.2 to 0.25>, "sharpen": <0.3 to 1.4>}
"box_2d" is the bounding box of the main subject in the chosen frame, on a 0-1000 scale. For a person, include the whole head and hair down to the waist.`,
      images,
      json: true,
      temperature: 0.2,
      maxOutputTokens: 300,
      timeoutMs: 45_000,
    })
    return sanitizePlan(JSON.parse(answer), files.length)
  } catch {
    return DEFAULT_PLAN
  }
}
