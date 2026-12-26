import { spawn } from "node:child_process"
import { createReadStream, createWriteStream, openAsBlob } from "node:fs"
import { mkdir, mkdtemp, readFile, readdir, rm, stat, statfs } from "node:fs/promises"
import { availableParallelism, tmpdir } from "node:os"
import path from "node:path"
import { Transform } from "node:stream"
import { pipeline } from "node:stream/promises"
import type { Config } from "../config.js"
import type { Storage } from "../storage/storage.js"
import type { MediaResult } from "./jobs.js"
import { pickCoverFrame } from "./cover.js"

/** Runs a tool and returns its stdout. With `onLine`, stdout is handed over line by line instead and not kept. */
export function runProcess(command: string, args: string[], signal?: AbortSignal, onLine?: (line: string) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true, signal, stdio: ["ignore", "pipe", "pipe"] })
    let output = "", overflow = false, partial = ""
    child.stdout.on("data", chunk => {
      if (onLine) {
        const lines = (partial + chunk.toString()).split("\n")
        partial = lines.pop() ?? ""
        if (partial.length > 64 * 1024) partial = ""
        for (const line of lines) onLine(line.trim())
        return
      }
      output += chunk.toString(); if (output.length > 1024 * 1024) { overflow = true; child.kill() }
    })
    child.stderr.on("data", () => {}) // consume the stream without retaining unbounded diagnostics or source paths
    child.once("error", reject)
    child.once("close", code => code === 0 && !overflow ? resolve(output) : reject(new Error("Media subprocess failed")))
  })
}

/** Groq accepts up to 25 MB per request. */
const GROQ_MAX_BYTES = 25 * 1024 * 1024

/**
 * Groq's hosted Whisper on a small Opus copy of the audio (24 kb/s, so about 2 hours fit in one request).
 * Returns null whenever it can't be used, so the caller falls back to the local model.
 * shortcut: longer audio goes to the local model instead of being split into chunks; chunk it if long lessons should use Groq too.
 */
export async function transcribeWithGroq(config: Config, input: string, format: string, dir: string, signal: AbortSignal,
  request: typeof fetch = fetch): Promise<MediaResult["transcript"] | null> {
  if (!config.GROQ_API_KEY) return null
  try {
    const audio = path.join(dir, "audio.ogg")
    await runProcess(config.MEDIA_FFMPEG, ["-nostdin", "-y", "-v", "error", "-protocol_whitelist", "file,pipe", "-f", format, "-i", input,
      "-map", "0:a:0", "-vn", "-ac", "1", "-ar", "16000", "-c:a", "libopus", "-b:a", "24k", audio], signal)
    if ((await stat(audio)).size > GROQ_MAX_BYTES) return null
    const form = new FormData()
    form.append("file", await openAsBlob(audio, { type: "audio/ogg" }), "audio.ogg")
    form.append("model", config.GROQ_WHISPER_MODEL)
    form.append("response_format", "verbose_json")
    const response = await request("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST", headers: { Authorization: `Bearer ${config.GROQ_API_KEY}` }, body: form,
      signal: AbortSignal.any([signal, AbortSignal.timeout(15 * 60_000)]),
    })
    if (!response.ok) { console.warn(`Groq transcription unavailable (HTTP ${response.status}); using the local model`); return null }
    const body = await response.json() as { segments?: { start: number; end: number; text: string }[] }
    if (!Array.isArray(body.segments)) return null
    return body.segments.map(s => ({ start: Number(s.start), end: Number(s.end), text: String(s.text ?? "").trim() }))
  } catch (e) {
    if (signal.aborted) throw e // the job was cancelled or timed out: don't start the local model
    console.warn("Groq transcription unavailable; using the local model")
    return null
  }
}

/**
 * Speech-to-text for one job: Groq's hosted Whisper when it is configured and answers; otherwise ffmpeg pulls the audio
 * out as a small 16 kHz mono WAV and the local Whisper model reads that. Half the cores go to it, the encodes use two threads.
 */
async function transcribe(config: Config, input: string, format: string, dir: string, signal: AbortSignal, onSeconds: (s: number) => void): Promise<{ transcript: MediaResult["transcript"]; model: string }> {
  const hosted = await transcribeWithGroq(config, input, format, dir, signal)
  if (hosted && hosted.every(s => typeof s.text === "string" && Number.isFinite(s.start) && Number.isFinite(s.end))) {
    console.info(`Transcript made by Groq (${config.GROQ_WHISPER_MODEL})`)
    return { transcript: hosted, model: `Groq · ${config.GROQ_WHISPER_MODEL}` }
  }
  const audio = path.join(dir, "audio.wav")
  const transcriptPath = path.join(dir, "transcript.json")
  try {
    await runProcess(config.MEDIA_FFMPEG, ["-nostdin", "-y", "-v", "error", "-protocol_whitelist", "file,pipe", "-f", format, "-i", input,
      "-map", "0:a:0", "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", audio], signal)
    const threads = Math.max(2, Math.floor(availableParallelism() / 2))
    await runProcess(config.MEDIA_PYTHON, ["worker/transcribe.py", audio, transcriptPath, config.MEDIA_MODEL_PATH, String(threads)], signal,
      line => { const m = /^progress ([\d.]+)$/.exec(line); if (m) onSeconds(Number(m[1])) })
  } catch { throw Object.assign(new Error("Transcription failed"), { name: "TranscriptionError" }) }
  if ((await stat(transcriptPath)).size > 10 * 1024 * 1024) throw new Error("Transcript too large")
  const transcript = JSON.parse(await readFile(transcriptPath, "utf8")) as MediaResult["transcript"]
  if (!Array.isArray(transcript) || transcript.some(s => typeof s.text !== "string" || !Number.isFinite(s.start) || !Number.isFinite(s.end))) throw new Error("Invalid transcript")
  console.info(`Transcript made by the local model (${path.basename(config.MEDIA_MODEL_PATH)})`)
  return { transcript, model: `Local · ${path.basename(config.MEDIA_MODEL_PATH)}` }
}

/** One job per worker, one encode at a time, with transcription running alongside. Neither input nor variants are held in RAM. */
/**
 * Encoded versions sit beside their original: videos/<course>/<video>/original.mp4 gets 720p.mp4 and 480p.mp4 in the
 * same folder. A retry writes the same names again, which is fine: a stale attempt can't finish (its lease is gone).
 * Originals from before keep their layouts: videos/<owner>/<video>/720p-<attempt>.mp4, then videos/assets/<asset>/<attempt>/720p.mp4.
 */
export function variantKey(assetId: string, sourceKey: string, attempt: string, height: number): string {
  const dir = sourceKey.slice(0, sourceKey.lastIndexOf("/"))
  if (/^videos\/[^/]+\/[^/]+\/original\.[a-z0-9]+$/.test(sourceKey)) return `${dir}/${height}p.mp4`
  return /^videos\/[^/]+\/[^/]+\/[^/]+$/.test(sourceKey) ? `${dir}/${height}p-${attempt}.mp4` : `videos/assets/${assetId}/${attempt}/${height}p.mp4`
}

export async function processMedia(storage: Storage, config: Config, assetId: string, sourceKey: string, attempt: string, signal?: AbortSignal,
  onProgress?: (percent: number) => void): Promise<MediaResult> {
  if (!storage.stream || !storage.putStream) throw new Error("Streaming storage is required")
  const source = await storage.head(sourceKey)
  if (!source || source.size > config.MEDIA_MAX_UPLOAD_BYTES) throw new Error("Invalid input size")
  const root = path.join(tmpdir(), "quantumlms-media")
  await mkdir(root, { recursive: true })
  const available = await statfs(root)
  if (available.bavail * available.bsize < config.MEDIA_TEMP_BUDGET_BYTES) throw new Error("Insufficient temporary storage")
  const dir = await mkdtemp(path.join(root, "job-"))
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal?.addEventListener("abort", abort, { once: true })
  if (signal?.aborted) abort()
  const timeout = setTimeout(abort, config.MEDIA_JOB_TIMEOUT_SECONDS * 1000)
  let diskCheckRunning = false
  const diskCheck = setInterval(async () => {
    if (diskCheckRunning) return
    diskCheckRunning = true
    try {
      let bytes = 0
      for (const entry of await readdir(dir)) bytes += (await stat(path.join(dir, entry))).size
      if (bytes > config.MEDIA_TEMP_BUDGET_BYTES) abort()
    } catch { abort() } finally { diskCheckRunning = false }
  }, 1000)
  // Both run at once; either failing stops the other, and cleanup waits until both have settled.
  let pending: Promise<unknown>[] = []
  try {
    let input = path.join(dir, "input.bin")
    const stream = await storage.stream(sourceKey)
    if (!stream) throw new Error("Source unavailable")
    let seen = 0
    const limit = new Transform({ transform(chunk, _encoding, cb) {
      seen += chunk.length
      cb(seen > source.size || seen > config.MEDIA_MAX_UPLOAD_BYTES ? new Error("Input size limit") : null, chunk)
    } })
    await pipeline(stream.stream, limit, createWriteStream(input), { signal: controller.signal })
    if (seen !== source.size) throw new Error("Incomplete source")
    const header = await storage.read(sourceKey, 16)
    const format = header?.data.subarray(4, 8).toString() === "ftyp" ? "mov"
      : header?.data.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) ? "matroska" : null
    if (!format) throw new Error("Unsupported media container")
    const probeFile = async (file: string) => JSON.parse(await runProcess(config.MEDIA_FFPROBE, ["-v", "error", "-f", format, "-protocol_whitelist", "file,pipe", "-show_format", "-show_streams", "-of", "json", file], controller.signal))
    let probe = await probeFile(input)
    // Browser recordings (MediaRecorder WebM, such as QuantumLive class recordings) carry no duration; a stream copy into
    // Matroska writes one, in seconds even for long files.
    if (!Number.isFinite(Number(probe.format.duration)) && format === "matroska") {
      const remuxed = path.join(dir, "remux.mkv")
      await runProcess(config.MEDIA_FFMPEG, ["-nostdin", "-y", "-v", "error", "-protocol_whitelist", "file,pipe", "-f", format, "-i", input, "-map", "0", "-c", "copy", "-f", "matroska", remuxed], controller.signal)
      await rm(input)
      input = remuxed
      probe = await probeFile(input)
    }
    const duration = Number(probe.format.duration)
    if (!Number.isFinite(duration) || duration <= 0 || duration > config.MEDIA_MAX_DURATION_SECONDS || !probe.streams.some((s: { codec_type: string }) => s.codec_type === "video")) throw new Error("Invalid video")
    const hasAudio = probe.streams.some((s: { codec_type: string }) => s.codec_type === "audio")
    // Progress: the two encodes are 75% of the work, the transcript 25%; 100% is set when the job is saved.
    let encoded = 0, transcribed = hasAudio ? 0 : 1
    const report = () => onProgress?.(95 * (0.75 * Math.min(1, encoded) + 0.25 * Math.min(1, transcribed)))
    // A video without a sound track has nothing to transcribe; it still gets its variants.
    const transcribing = hasAudio ? transcribe(config, input, format, dir, controller.signal, s => { transcribed = s / duration; report() }).then(t => { transcribed = 1; report(); return t })
      : Promise.resolve({ transcript: [] as MediaResult["transcript"], model: undefined })
    // A source that is already web-ready H.264 at 720p or less is copied as the 720p version instead of re-encoded
    // (well under a second instead of minutes). Its audio is copied too when it is already AAC.
    const video = probe.streams.find((s: { codec_type: string }) => s.codec_type === "video") as { codec_name?: string; pix_fmt?: string; width?: number; height?: number }
    const audioCodec = (probe.streams.find((s: { codec_type: string }) => s.codec_type === "audio") as { codec_name?: string } | undefined)?.codec_name
    // A browser recording changes size when its window does, but a video file keeps one: every frame is fitted into the first one's shape.
    const [w, h] = [Number(video.width), Number(video.height)], even = (n: number) => 2 * Math.round(n / 2)
    const scaleTo = (height: number) => {
      if (format !== "matroska" || !(w > 0) || !(h > 0)) return `scale=-2:'min(${height},ih)':flags=bilinear`
      const H = even(Math.min(height, h)), W = even(w * H / h)
      return `scale=${W}:${H}:force_original_aspect_ratio=decrease:flags=bilinear,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1`
    }
    const copyTop = video.codec_name === "h264" && video.pix_fmt === "yuv420p" && Number(video.height) > 0 && Number(video.height) <= 720
    const encoding = (async () => {
      const variants: MediaResult["variants"] = []
      for (const [index, height] of [720, 480].entries()) {
        const output = path.join(dir, `${height}.mp4`)
        const copy = copyTop && height === 720
        // Otherwise "veryfast" on every core: about 4x quicker than "fast" on two threads, for slightly larger files.
        // Faster x264 presets barely help here (decode and scaling dominate) and make files 2-4x bigger. Bilinear scaling is
        // cheaper than the default bicubic and looks the same at these sizes.
        const videoArgs = copy ? ["-c:v", "copy"] : ["-vf", scaleTo(height), "-c:v", "libx264", "-preset", "veryfast", "-crf", "24"]
        // AAC sound is copied into every version: re-encoding it took as long as half the video encode.
        const audioArgs = audioCodec === "aac" ? ["-c:a", "copy"] : ["-c:a", "aac", "-b:a", "96k"]
        await runProcess(config.MEDIA_FFMPEG, ["-nostdin", "-y", "-v", "error", "-protocol_whitelist", "file,pipe", "-f", format, "-i", input,
          "-map", "0:v:0", "-map", "0:a:0?", ...videoArgs,
          ...audioArgs, "-movflags", "+faststart", "-fs", String(config.MEDIA_TEMP_BUDGET_BYTES - source.size), "-progress", "pipe:1", "-nostats", output], controller.signal,
          line => { const m = /^out_time_us=(\d+)$/.exec(line); if (m) { encoded = (index + Math.min(1, Number(m[1]) / 1e6 / duration)) / 2; report() } })
        const info = await stat(output)
        const outputProbe = JSON.parse(await runProcess(config.MEDIA_FFPROBE, ["-v", "error", "-show_format", "-show_streams", "-of", "json", output], controller.signal))
        if (Math.abs(Number(outputProbe.format.duration) - duration) > 2) throw new Error("Output was truncated")
        const key = variantKey(assetId, sourceKey, attempt, height)
        await storage.putStream!(key, createReadStream(output), info.size, "video/mp4") // checked at the top
        variants.push({ quality: `${height}p`, key, bytes: info.size, height: Number(outputProbe.streams.find((s: { codec_type: string }) => s.codec_type === "video").height) })
        await rm(output)
        encoded = (index + 1) / 2; report()
      }
      return variants
    })()
    // The cover is picked while the variants encode. It is a bonus: a video without a usable still is still a finished video.
    const covering = (async () => {
      const frame = await pickCoverFrame(config, input, duration, dir, controller.signal)
      if (!frame) return undefined
      // Readable and flat (the public cover route takes no folders): covers/<course>-<video>-<time>.jpg.
      const folders = /^videos\/([^/]+)\/([^/]+)\/original\.[a-z0-9]+$/.exec(sourceKey)
      const key = folders ? `covers/${folders[1]}-${folders[2]}-${Date.now().toString(36)}.jpg` : `covers/frame-${assetId}-${Date.now().toString(36)}.jpg`
      await storage.put(key, frame, "image/jpeg")
      return key
    })().catch(() => undefined)
    pending = [transcribing, encoding, covering]
    const [{ transcript, model: transcriptModel }, variants] = await Promise.all([transcribing, encoding].map(p => p.catch(e => { abort(); throw e }))) as [{ transcript: MediaResult["transcript"]; model?: string }, MediaResult["variants"]]
    const chapters: MediaResult["chapters"] = []
    for (const segment of transcript) {
      if (!chapters.length || segment.start >= chapters[chapters.length - 1].start + 300) chapters.push({ start: segment.start, title: segment.text.trim().slice(0, 100) || `Chapter ${chapters.length + 1}` })
    }
    const poster = await covering
    return { duration, variants, transcript, transcriptModel, chapters, poster }
  } finally {
    await Promise.allSettled(pending)
    clearTimeout(timeout); clearInterval(diskCheck); signal?.removeEventListener("abort", abort)
    // dir comes only from mkdtemp under this worker's own root.
    if (path.resolve(dir).startsWith(path.resolve(root) + path.sep)) await rm(dir, { recursive: true, force: true })
  }
}
