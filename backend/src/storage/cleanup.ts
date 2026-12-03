import { and, inArray, ne, sql } from "drizzle-orm"
import type { FastifyBaseLogger } from "fastify"
import type { AppContext } from "../context.js"
import { media_variants, processing_jobs, upload_intents } from "../db/schema.js"

/**
 * Deletes what nothing can use any more: uploads never verified (their window closed a day ago) or quarantined, video
 * files from processing attempts that were superseded or failed, and AI day counters older than three days.
 */
export async function cleanupSweep(ctx: AppContext) {
  // A pending intent can't be verified once expired. Files go before rows: a file without its intent row could be served.
  const stale = (await ctx.db.select({ key: upload_intents.key }).from(upload_intents)
    .where(and(ne(upload_intents.state, "verified"), sql`${upload_intents.expires_at} < now() - interval '1 day'`)).orderBy(upload_intents.expires_at).limit(500)).map((r) => r.key)
  if (stale.length) {
    await ctx.storage.remove(stale)
    await ctx.db.delete(upload_intents).where(and(inArray(upload_intents.key, stale), ne(upload_intents.state, "verified")))
  }

  // Variants live at videos/assets/<asset>/<attempt>/<height>p.mp4. Listing comes before the database reads, so a file
  // written by a running job is seen with its job still processing (skipped) or already in media_variants (kept).
  // shortcut: lists every variant file each run; fine for tens of thousands of files, past that track attempts in the database.
  const files = (await ctx.storage.list("videos/assets/")).filter((k) => /^videos\/assets\/[^/]+\/[^/]+\/[^/]+$/.test(k))
  if (files.length) {
    const kept = new Set((await ctx.db.select({ key: media_variants.key }).from(media_variants)).map((r) => r.key))
    const busy = new Set((await ctx.db.select({ id: processing_jobs.asset_id }).from(processing_jobs).where(sql`${processing_jobs.state} = 'processing'`)).map((r) => r.id))
    const orphans = files.filter((k) => !kept.has(k) && !busy.has(k.split("/")[2]))
    if (orphans.length) await ctx.storage.remove(orphans)
  }

  await ctx.db.execute(sql`delete from lms.app_state where key like 'ai:%' and updated_at < now() - interval '3 days'`)
}

export function startCleanupSweep(ctx: AppContext, log: FastifyBaseLogger) {
  if (!ctx.config.CLEANUP_SWEEP_SECONDS) return () => {}
  let active = false
  const timer = setInterval(async () => {
    if (active) return
    active = true
    try { await cleanupSweep(ctx) } catch (err) { log.error({ err }, "Storage cleanup failed; will retry") } finally { active = false }
  }, ctx.config.CLEANUP_SWEEP_SECONDS * 1000)
  timer.unref()
  return () => clearInterval(timer)
}
