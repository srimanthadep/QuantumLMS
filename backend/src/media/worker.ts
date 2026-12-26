import { setTimeout as delay } from "node:timers/promises"
import { eq } from "drizzle-orm"
import { loadConfig } from "../config.js"
import { createDb, createPool } from "../db/client.js"
import { createStorage } from "../bootstrap.js"
import { media_assets } from "../db/schema.js"
import { claimJob, failJob, finishJob, renewLease, reportProgress } from "./jobs.js"
import { assembleClassRecording } from "./assemble.js"
import { processMedia } from "./processor.js"
import { attachAssetToLesson } from "./attach.js"
import { initSentry, Sentry } from "../sentry.js"

const config = loadConfig()
initSentry(config, "media-worker")
const pool = createPool({ ...config, DATABASE_POOL_MAX: 2 })
const db = createDb(pool)
const { storage } = createStorage(config)
let stopping = false
let current: AbortController | undefined
const stop = () => { stopping = true; current?.abort() }
process.on("SIGTERM", stop)
process.on("SIGINT", stop)
try {
  while (!stopping) {
    // A dropped database connection (ECONNRESET from the pooler) must not stop the worker: wait and ask again.
    let job: Awaited<ReturnType<typeof claimJob>>
    try { job = await claimJob(db, config.MEDIA_LEASE_SECONDS) }
    catch (error) {
      console.error(JSON.stringify({ event: "media_claim_failed", error: (error as Error)?.message }))
      await delay(Math.max(5, config.MEDIA_POLL_SECONDS) * 1000)
      continue
    }
    if (!job) { await delay(config.MEDIA_POLL_SECONDS * 1000); continue }
    current = new AbortController()
    const controller = current
    let renewing = false
    const heartbeat = setInterval(async () => {
      if (renewing) return
      renewing = true
      try { if (!await renewLease(db, job, config.MEDIA_LEASE_SECONDS)) controller.abort() }
      catch { controller.abort() } finally { renewing = false }
    }, config.MEDIA_LEASE_SECONDS * 1000 / 3)
    try {
      const asset = await db.query.media_assets.findFirst({ where: eq(media_assets.id, job.asset_id) })
      if (!asset) throw new Error("Asset missing")
      // The latest percentage is saved at most every two seconds.
      let latest = 0, saved = 0
      const progressTimer = setInterval(() => { if (Math.round(latest) !== saved) { saved = Math.round(latest); reportProgress(db, job, saved).catch(() => {}) } }, 2000)
      await assembleClassRecording(db, storage, config, asset, controller.signal)
      const result = await processMedia(storage, config, asset.id, asset.source_key, job.lease_token!, controller.signal, p => { latest = p })
        .finally(() => clearInterval(progressTimer))
      if (await finishJob(db, job, result) && asset.target_lesson_id) {
        // Its own transaction after the job is done: a lesson that changed meanwhile never fails a finished video.
        try { await attachAssetToLesson(db, asset.id, asset.target_lesson_id, asset.owner_id, { onlyIfEmpty: true }) }
        catch { console.error(JSON.stringify({ event: "media_auto_attach_skipped", asset: asset.id })) }
      }
    } catch (error) {
      console.error(JSON.stringify({ event: "media_job_failed", job: job.id, attempt: job.attempts, error: (error as Error)?.message }))
      // A stop (abort) is not a failure worth reporting.
      if (!controller.signal.aborted) Sentry.captureException(error, { tags: { job: String(job.id), asset: String(job.asset_id) }, extra: { attempt: job.attempts } })
      // If even this write fails, the lease runs out and the job is claimed again later.
      try { await failJob(db, job, error) } catch { console.error(JSON.stringify({ event: "media_fail_record_failed", job: job.id })) }
    } finally { clearInterval(heartbeat); current = undefined }
  }
} finally { await pool.end(); await Sentry.flush(2000).catch(() => undefined) }
