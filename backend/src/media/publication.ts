import { and, eq, sql } from "drizzle-orm"
import type { Tx } from "../db/client.js"
import { course_modules, lessons, media_assets, media_variants } from "../db/schema.js"
import { badRequest } from "../errors.js"

export async function assertPublishable(db: Tx, courseId: string) {
  const modules = await db.select().from(course_modules).where(and(eq(course_modules.course_id, courseId), sql`${course_modules.archived_at} is null`))
  const content = await db.select().from(lessons).where(and(eq(lessons.course_id, courseId), sql`${lessons.archived_at} is null`))
  if (!modules.length || !content.length || modules.some(m => !content.some(l => l.module_id === m.id))) throw badRequest("Every published course needs modules with lessons")
  for (const lesson of content) {
    if (!modules.some(m => m.id === lesson.module_id)) throw badRequest("A lesson belongs to a different course module")
    if (lesson.type === "video") {
      if (!lesson.media_asset_id) throw badRequest("Every video lesson needs a processed media asset")
      const [asset] = await db.select().from(media_assets).where(eq(media_assets.id, lesson.media_asset_id))
      const variants = await db.select().from(media_variants).where(eq(media_variants.asset_id, lesson.media_asset_id))
      if (asset?.state !== "ready" || asset.course_id !== courseId || !variants.length) throw badRequest("Video processing must finish successfully before publishing")
    } else if (lesson.type === "slides" || lesson.type === "notes") {
      if (!lesson.content_key) throw badRequest(`Upload the file for "${lesson.title}" before publishing`)
    } else if (lesson.type === "code") {
      const c = lesson.content as { statement?: string; starter?: string }
      if (!c.statement?.trim() && !c.starter?.trim()) throw badRequest(`Add the exercise for "${lesson.title}" before publishing`)
    } else if (!lesson.summary.trim()) throw badRequest(`Add text to "${lesson.title}" before publishing`)
  }
}
