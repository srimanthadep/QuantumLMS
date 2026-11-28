import { spawn } from "node:child_process"
import { createReadStream, createWriteStream } from "node:fs"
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

/**
 * Speech-to-text for one job: ffmpeg pulls the audio out as a small 16 kHz mono WAV (a fraction of a second), then the
 * local Whisper model reads that instead of decoding the whole video. Half the cores go to it, the encodes use two threads.
 */
async function transcribe(config: Config, input: string, format: string, dir: string, signal: AbortSignal, onSeconds: (s: number) => void): Promise<MediaResult["transcript"]> {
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
  return transcript
}

/** One job per worker, one encode at a time, with transcription running alongside. Neither input nor variants are held in RAM. */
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
      : Promise.resolve([] as MediaResult["transcript"])
    // A source that is already web-ready H.264 at 720p or less is copied as the 720p version instead of re-encoded
    // (well under a second instead of minutes). Its audio is copied too when it is already AAC.
    const video = probe.streams.find((s: { codec_type: string }) => s.codec_type === "video") as { codec_name?: string; pix_fmt?: string; height?: number }
    const audioCodec = (probe.streams.find((s: { codec_type: string }) => s.codec_type === "audio") as { codec_name?: string } | undefined)?.codec_name
    const copyTop = video.codec_name === "h264" && video.pix_fmt === "yuv420p" && Number(video.height) > 0 && Number(video.height) <= 720
    const encoding = (async () => {
      const variants: MediaResult["variants"] = []
      for (const [index, height] of [720, 480].entries()) {
        const output = path.join(dir, `${height}.mp4`)
        const copy = copyTop && height === 720
        // Otherwise "veryfast" on every core: about 4x quicker than "fast" on two threads, for slightly larger files.
        const videoArgs = copy ? ["-c:v", "copy"] : ["-vf", `scale=-2:'min(${height},ih)'`, "-c:v", "libx264", "-preset", "veryfast", "-crf", "24"]
        const audioArgs = copy && audioCodec === "aac" ? ["-c:a", "copy"] : ["-c:a", "aac", "-b:a", "96k"]
        await runProcess(config.MEDIA_FFMPEG, ["-nostdin", "-y", "-v", "error", "-protocol_whitelist", "file,pipe", "-f", format, "-i", input,
          "-map", "0:v:0", "-map", "0:a:0?", ...videoArgs,
          ...audioArgs, "-movflags", "+faststart", "-fs", String(config.MEDIA_TEMP_BUDGET_BYTES - source.size), "-progress", "pipe:1", "-nostats", output], controller.signal,
          line => { const m = /^out_time_us=(\d+)$/.exec(line); if (m) { encoded = (index + Math.min(1, Number(m[1]) / 1e6 / duration)) / 2; report() } })
        const info = await stat(output)
        const outputProbe = JSON.parse(await runProcess(config.MEDIA_FFPROBE, ["-v", "error", "-show_format", "-show_streams", "-of", "json", output], controller.signal))
        if (Math.abs(Number(outputProbe.format.duration) - duration) > 2) throw new Error("Output was truncated")
        const key = `videos/assets/${assetId}/${attempt}/${height}p.mp4`
        await storage.putStream!(key, createReadStream(output), info.size, "video/mp4") // checked at the top
        variants.push({ quality: `${height}p`, key, bytes: info.size, height: Number(outputProbe.streams.find((s: { codec_type: string }) => s.codec_type === "video").height) })
        await rm(output)
        encoded = (index + 1) / 2; report()
      }
      return variants
    })()
    pending = [transcribing, encoding]
    const [transcript, variants] = await Promise.all([transcribing, encoding].map(p => p.catch(e => { abort(); throw e }))) as [MediaResult["transcript"], MediaResult["variants"]]
    const chapters: MediaResult["chapters"] = []
    for (const segment of transcript) {
      if (!chapters.length || segment.start >= chapters[chapters.length - 1].start + 300) chapters.push({ start: segment.start, title: segment.text.trim().slice(0, 100) || `Chapter ${chapters.length + 1}` })
    }
    // A cover is a bonus: a video without a usable still is still a finished video.
    let poster: string | undefined
    try {
      const frame = await pickCoverFrame(config, input, duration, dir, controller.signal)
      if (frame) {
        poster = `covers/frame-${assetId}-${Date.now().toString(36)}.jpg`
        await storage.put(poster, frame, "image/jpeg")
      }
    } catch { poster = undefined }
    return { duration, variants, transcript, chapters, poster }
  } finally {
    await Promise.allSettled(pending)
    clearTimeout(timeout); clearInterval(diskCheck); signal?.removeEventListener("abort", abort)
    // dir comes only from mkdtemp under this worker's own root.
    if (path.resolve(dir).startsWith(path.resolve(root) + path.sep)) await rm(dir, { recursive: true, force: true })
  }
}
