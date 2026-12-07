import assert from "node:assert/strict"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { test } from "node:test"
import { createHarness } from "./helpers.js"
import { processMedia, runProcess, transcribeWithGroq } from "../src/media/processor.js"
import type { Config } from "../src/config.js"

/** A one-second blue clip, with a tone when `withAudio`. */
async function fixture(dir: string, withAudio: boolean) {
  const input = path.join(dir, withAudio ? "with-audio.mp4" : "silent.mp4")
  await runProcess("ffmpeg", ["-nostdin", "-y", "-v", "error", "-f", "lavfi", "-i", "color=c=blue:s=160x90:r=10",
    ...(withAudio ? ["-f", "lavfi", "-i", "sine=frequency=440:sample_rate=16000"] : []),
    "-t", "1", "-c:v", "libx264", "-pix_fmt", "yuv420p", ...(withAudio ? ["-c:a", "aac", "-shortest"] : []), input])
  return readFile(input)
}

test("a video with sound and a missing transcription dependency fails instead of fabricating a transcript", async () => {
  const h = await createHarness()
  const dir = await mkdtemp(path.join(tmpdir(), "qlms-encoder-test-"))
  try {
    await h.ctx.storage.put("videos/processor-fixture/with-audio.mp4", await fixture(dir, true), "video/mp4")
    await assert.rejects(processMedia(h.ctx.storage, { ...h.ctx.config, MEDIA_TEMP_BUDGET_BYTES: 32 * 1024 * 1024,
      MEDIA_PYTHON: path.join(dir, "missing-interpreter"), MEDIA_JOB_TIMEOUT_SECONDS: 30 }, "asset-one", "videos/processor-fixture/with-audio.mp4", "attempt-one"), { name: "TranscriptionError" })
  } finally { await h.close(); await rm(dir, { recursive: true, force: true }) }
})

test("real FFmpeg streams separate variants, and a silent video finishes with an empty transcript without running the transcriber", async () => {
  const h = await createHarness()
  const dir = await mkdtemp(path.join(tmpdir(), "qlms-encoder-test-"))
  try {
    await h.ctx.storage.put("videos/processor-fixture/silent.mp4", await fixture(dir, false), "video/mp4")
    // The interpreter does not exist, so a call to it would fail the job.
    const progress: number[] = []
    const result = await processMedia(h.ctx.storage, { ...h.ctx.config, MEDIA_TEMP_BUDGET_BYTES: 32 * 1024 * 1024,
      MEDIA_PYTHON: path.join(dir, "missing-interpreter"), MEDIA_JOB_TIMEOUT_SECONDS: 30 }, "asset-two", "videos/processor-fixture/silent.mp4", "attempt-one", undefined, p => progress.push(p))
    // Progress only moves forward and ends at 95%; the last 5% is saving the job.
    assert.ok(progress.length >= 2, `progress reports: ${progress.length}`)
    assert.ok(progress.every((p, i) => i === 0 || p >= progress[i - 1]))
    assert.equal(Math.round(progress.at(-1)!), 95)
    assert.deepEqual(result.transcript, [])
    assert.deepEqual(result.chapters, [])
    assert.deepEqual(result.variants.map(v => v.quality), ["720p", "480p"])
    const stored = await h.ctx.storage.list("videos/assets/asset-two/attempt-one/")
    assert.equal(stored.length, 2)
  } finally { await h.close(); await rm(dir, { recursive: true, force: true }) }
})

/** The codec of a stored variant, by reading it back and asking ffprobe. */
async function variantCodec(h: Awaited<ReturnType<typeof createHarness>>, dir: string, key: string) {
  const file = path.join(dir, path.basename(key))
  const stored = await h.ctx.storage.read(key, 64 * 1024 * 1024)
  assert.ok(stored)
  await writeFile(file, stored.data)
  return (await runProcess("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name", "-of", "csv=p=0", file])).trim()
}

test("a web-ready H.264 source is copied for 720p; anything else is encoded to H.264", async () => {
  const h = await createHarness()
  const dir = await mkdtemp(path.join(tmpdir(), "qlms-encoder-test-"))
  try {
    const config = { ...h.ctx.config, MEDIA_TEMP_BUDGET_BYTES: 32 * 1024 * 1024, MEDIA_JOB_TIMEOUT_SECONDS: 30 }
    // MPEG-4 Part 2 is not something browsers play, so both variants must be re-encoded.
    const mpeg4 = path.join(dir, "mpeg4.mp4")
    await runProcess("ffmpeg", ["-nostdin", "-y", "-v", "error", "-f", "lavfi", "-i", "color=c=red:s=160x90:r=10", "-t", "1", "-c:v", "mpeg4", mpeg4])
    await h.ctx.storage.put("videos/processor-fixture/mpeg4.mp4", await readFile(mpeg4), "video/mp4")
    const encoded = await processMedia(h.ctx.storage, config, "asset-three", "videos/processor-fixture/mpeg4.mp4", "attempt-one")
    for (const v of encoded.variants) assert.equal(await variantCodec(h, dir, v.key), "h264")

    // An H.264 source keeps its own stream for 720p, and 480p is still produced.
    const source = await fixture(dir, false)
    await h.ctx.storage.put("videos/processor-fixture/h264.mp4", source, "video/mp4")
    const copied = await processMedia(h.ctx.storage, config, "asset-four", "videos/processor-fixture/h264.mp4", "attempt-one")
    assert.deepEqual(copied.variants.map(v => v.quality), ["720p", "480p"])
    for (const v of copied.variants) assert.equal(await variantCodec(h, dir, v.key), "h264")
  } finally { await h.close(); await rm(dir, { recursive: true, force: true }) }
})

test("the cover picker skips black screens and takes a detailed frame from the video", async () => {
  const { pickCoverFrame } = await import("../src/media/cover.js")
  // Only the ffmpeg path matters here; no AI key, so the ranking alone decides.
  const config = { MEDIA_FFMPEG: "ffmpeg", MEDIA_FFPROBE: "ffprobe" } as import("../src/config.js").Config
  const dir = await mkdtemp(path.join(tmpdir(), "qlms-cover-"))
  try {
    const black = path.join(dir, "black.mp4"), detailed = path.join(dir, "detailed.mp4")
    await runProcess("ffmpeg", ["-nostdin", "-y", "-v", "error", "-f", "lavfi", "-i", "color=c=black:s=640x360:r=10", "-t", "4", "-c:v", "libx264", "-pix_fmt", "yuv420p", black])
    await runProcess("ffmpeg", ["-nostdin", "-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=10", "-t", "4", "-c:v", "libx264", "-pix_fmt", "yuv420p", detailed])
    assert.equal(await pickCoverFrame(config, black, 4, dir), null, "a black video has no cover")
    const frame = await pickCoverFrame(config, detailed, 4, dir)
    assert.ok(frame && frame.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])), "a JPEG still comes back")
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("an AI edit plan is clamped to a mild range, and the crop always stays inside the frame", async () => {
  const { sanitizePlan, editFilters } = await import("../src/media/cover.js")
  const wild = sanitizePlan({ frame: 9, brightness: 3, contrast: -1, saturation: "lots", sharpen: 99, box_2d: [-50, 900, 2000, 1200] }, 4)
  assert.equal(wild.frame, 3, "frame numbers are 1-based and capped")
  assert.deepEqual([wild.brightness, wild.contrast, wild.saturation, wild.sharpen], [0.1, 0.95, 1.12, 1.4])
  assert.ok(wild.subject.x + wild.subject.w <= 1 && wild.subject.y >= 0 && wild.subject.y + wild.subject.h <= 1, "boxes are clipped to the frame")
  assert.deepEqual(sanitizePlan({ box_2d: "somewhere" }, 4).subject, { x: 0, y: 0, w: 1, h: 1 }, "no box means the whole frame")
  for (const size of [{ width: 832, height: 464 }, { width: 1280, height: 720 }, { width: 720, height: 1280 }]) {
    const crop = /crop=(\d+):(\d+):(\d+):(\d+)/.exec(editFilters(size, { ...wild, subject: { x: 0.85, y: 0.8, w: 0.15, h: 0.2 } }))!.slice(1).map(Number)
    const [w, h, x, y] = crop
    assert.ok(x + w <= size.width && y + h <= size.height, `crop fits ${size.width}x${size.height}`)
    assert.ok(Math.abs(w / h - 16 / 9) < 0.02, "the crop is 16:9")
  }
})

test("a browser recording without a duration (live WebM, like a QuantumLive class recording) is repaired and processed", async () => {
  const h = await createHarness()
  const dir = await mkdtemp(path.join(tmpdir(), "qlms-webm-test-"))
  try {
    const webm = path.join(dir, "class.webm")
    await runProcess("ffmpeg", ["-nostdin", "-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=320x180:r=10", "-t", "3", "-c:v", "libvpx", "-b:v", "300k", "-live", "1", "-f", "webm", webm])
    assert.equal((await runProcess("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", webm])).trim(), "N/A", "the fixture has no duration, like MediaRecorder output")
    await h.ctx.storage.put("videos/processor-fixture/class.webm", await readFile(webm), "video/webm")
    const result = await processMedia(h.ctx.storage, { ...h.ctx.config, MEDIA_TEMP_BUDGET_BYTES: 32 * 1024 * 1024, MEDIA_JOB_TIMEOUT_SECONDS: 60, GEMINI_API_KEY: undefined },
      "asset-webm", "videos/processor-fixture/class.webm", "attempt-one")
    assert.ok(Math.abs(result.duration - 3) < 0.5, `duration ${result.duration}`)
    assert.deepEqual(result.variants.map((v) => v.quality), ["720p", "480p"])
  } finally { await h.close(); await rm(dir, { recursive: true, force: true }) }
})

test("Groq transcribes when it answers; no key, an error status or a network failure fall back to the local model (null)", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "qlms-groq-test-"))
  try {
    await fixture(dir, true)
    const input = path.join(dir, "with-audio.mp4")
    const config = { MEDIA_FFMPEG: "ffmpeg", GROQ_API_KEY: "test-key", GROQ_WHISPER_MODEL: "whisper-large-v3-turbo" } as Config
    const signal = new AbortController().signal
    let sent: { url: string; auth: string; model: unknown } | undefined
    const ok = (async (url: string, init: RequestInit) => {
      sent = { url, auth: new Headers(init.headers).get("authorization") ?? "", model: (init.body as FormData).get("model") }
      return Response.json({ segments: [{ start: 0, end: 0.9, text: " A tone. " }] })
    }) as unknown as typeof fetch
    assert.deepEqual(await transcribeWithGroq(config, input, "mov", dir, signal, ok), [{ start: 0, end: 0.9, text: "A tone." }])
    assert.equal(sent?.url, "https://api.groq.com/openai/v1/audio/transcriptions")
    assert.equal(sent?.auth, "Bearer test-key")
    assert.equal(sent?.model, "whisper-large-v3-turbo")

    const limited = (async () => new Response("rate limited", { status: 429 })) as unknown as typeof fetch
    assert.equal(await transcribeWithGroq(config, input, "mov", dir, signal, limited), null)
    const offline = (async () => { throw new TypeError("fetch failed") }) as unknown as typeof fetch
    assert.equal(await transcribeWithGroq(config, input, "mov", dir, signal, offline), null)
    assert.equal(await transcribeWithGroq({ ...config, GROQ_API_KEY: undefined }, input, "mov", dir, signal, ok), null)
  } finally { await rm(dir, { recursive: true, force: true }) }
})
