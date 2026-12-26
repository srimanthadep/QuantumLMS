import { createReadStream, createWriteStream } from "node:fs"
import { mkdir, mkdtemp, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { pipeline } from "node:stream/promises"
import { eq } from "drizzle-orm"
import type { Config } from "../config.js"
import type { Db } from "../db/client.js"
import { live_recording_segments } from "../db/schema.js"
import { partKey } from "../live/recording.js"
import type { Storage } from "../storage/storage.js"
import { runProcess } from "./processor.js"

/**
 * Joins the pieces of an automatic class recording into the video the processor expects, then deletes them. The pieces of one
 * stretch are one WebM file cut up, so they join byte by byte; several stretches (the teacher left and came back) are re-encoded
 * to one size, because each may have been recorded in a different window size.
 */
export async function assembleClassRecording(db: Db, storage: Storage, config: Config, asset: { id: string; source_key: string }, signal?: AbortSignal) {
  const segments = await db.select().from(live_recording_segments).where(eq(live_recording_segments.asset_id, asset.id)).orderBy(live_recording_segments.position)
  if (!segments.length) return
  const uploaded = (await Promise.all(segments.map((s) => storage.list(s.folder)))).flat()
  if (!(await storage.head(asset.source_key))) {
    const have = new Set(uploaded)
    const root = path.join(tmpdir(), "quantumlms-media")
    await mkdir(root, { recursive: true })
    const dir = await mkdtemp(path.join(root, "join-"))
    try {
      const files: string[] = []
      for (const segment of segments) {
        const file = path.join(dir, `${segment.position}.webm`)
        // A piece whose upload never finished ends the stretch: what comes after it can't be played without it.
        let n = 0
        for (; n < segment.parts && have.has(partKey(segment.folder, n)); n++) {
          const part = await storage.stream!(partKey(segment.folder, n))
          if (!part) break
          await pipeline(part.stream, createWriteStream(file, { flags: "a" }), { signal })
        }
        if (n) files.push(file)
      }
      if (!files.length) throw new Error("The class recording has no usable pieces")
      let joined = files[0]
      if (files.length > 1) {
        joined = path.join(dir, "joined.mkv")
        const fit = files.map((_, i) => `[${i}:v:0]scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p[v${i}];[${i}:a:0]aresample=48000:async=1[a${i}]`).join(";")
        await runProcess(config.MEDIA_FFMPEG, ["-nostdin", "-y", "-v", "error", ...files.flatMap((f) => ["-i", f]),
          "-filter_complex", `${fit};${files.map((_, i) => `[v${i}][a${i}]`).join("")}concat=n=${files.length}:v=1:a=1[v][a]`, "-map", "[v]", "-map", "[a]",
          "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-c:a", "aac", "-b:a", "96k", joined], signal)
      }
      await storage.putStream!(asset.source_key, createReadStream(joined), (await stat(joined)).size, "video/webm")
    } finally { await rm(dir, { recursive: true, force: true }) }
  }
  if (uploaded.length) await storage.remove(uploaded)
}
