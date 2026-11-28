// Gives courses that already have videos a cover taken from their own video (new uploads get one during processing).
// For each course, the first video lesson in curriculum order provides the still. Safe to run again: courses that
// already wear a video still are skipped unless --force is passed.
//   npx tsx --env-file=.env scripts/backfill-video-covers.ts [--force]
import { createWriteStream } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { pipeline } from "node:stream/promises"
import { eq, sql } from "drizzle-orm"
import { loadConfig } from "../src/config.js"
import { createDb, createPool } from "../src/db/client.js"
import { createStorage } from "../src/bootstrap.js"
import { courses, media_assets } from "../src/db/schema.js"
import { pickCoverFrame } from "../src/media/cover.js"
import { VIDEO_COVER_PREFIX } from "../src/media/attach.js"

const force = process.argv.includes("--force")
const config = loadConfig()
const pool = createPool({ ...config, DATABASE_POOL_MAX: 2 })
const db = createDb(pool)
const { storage } = createStorage(config)

const rows = await db.execute(sql`
  select distinct on (c.id) c.id as course_id, c.title, c.image, a.id as asset_id, a.duration_seconds, a.poster_key, v.key as video_key
  from lms.courses c
  join lms.lessons l on l.course_id = c.id and l.archived_at is null and l.type = 'video' and l.media_asset_id is not null
  join lms.course_modules m on m.id = l.module_id
  join lms.media_assets a on a.id = l.media_asset_id and a.state = 'ready'
  join lms.media_variants v on v.asset_id = a.id
  order by c.id, m.position, l.position, (v.quality = '720p') desc`)

for (const r of rows.rows as { course_id: string; title: string; image: string; asset_id: string; duration_seconds: number | null; poster_key: string | null; video_key: string }[]) {
  if (!force && r.image.startsWith(VIDEO_COVER_PREFIX)) { console.log(`skip  ${r.title}: already has a video cover`); continue }
  let poster = r.poster_key
  if (!poster || force) {
    const dir = await mkdtemp(path.join(tmpdir(), "qlms-cover-"))
    try {
      const file = path.join(dir, "video.mp4")
      const stream = await storage.stream!(r.video_key)
      if (!stream) { console.log(`skip  ${r.title}: video file missing`); continue }
      await pipeline(stream.stream, createWriteStream(file))
      const frame = await pickCoverFrame(config, file, r.duration_seconds || 30, dir)
      if (!frame) { console.log(`skip  ${r.title}: no usable frame`); continue }
      poster = `covers/frame-${r.asset_id}-${Date.now().toString(36)}.jpg`
      await storage.put(poster, frame, "image/jpeg")
      await db.update(media_assets).set({ poster_key: poster }).where(eq(media_assets.id, r.asset_id))
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
  await db.update(courses).set({ image: `/api/files/${poster}` }).where(eq(courses.id, r.course_id))
  console.log(`cover ${r.title}: /api/files/${poster}`)
}
await pool.end()
