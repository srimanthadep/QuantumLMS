import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { eq, sql } from "drizzle-orm"
import { createHarness, type TestHarness, type TestUser } from "./helpers.js"
import { media_assets, processing_jobs, lessons, courses } from "../src/db/schema.js"
import { claimJob, finishJob, failJob } from "../src/media/jobs.js"

let h: TestHarness, admin: TestUser, course: string, moduleId: string
before(async () => {
  h = await createHarness(); admin = await h.user({ groups: ["admins"] })
  const c = await admin.call("POST", "/api/admin/courses", { title: "Media course", instructor: "Media teacher", category: "Testing" })
  assert.equal(c.status, 201); course = c.body.course.id
  const m = await admin.call("POST", `/api/admin/courses/${course}/modules`, { title: "First module" })
  assert.equal(m.status, 201); moduleId = m.body.module.id
})
after(async () => { await h.ctx.db.delete(courses).where(eq(courses.id, course)); await h.close() })

async function upload(bytes = Buffer.from("0000ftypfake video fixture")) {
  const response = await admin.call("POST", "/api/admin/media/uploads", { courseId: course, filename: "lesson.mp4", contentType: "video/mp4", bytes: bytes.length })
  assert.equal(response.status, 200, JSON.stringify(response.body))
  const { asset } = response.body
  await h.ctx.storage.put(asset.source_key, bytes, "video/mp4")
  const queued = await admin.call("POST", `/api/admin/media/${asset.id}/finalize`, {})
  assert.equal(queued.status, 200, JSON.stringify(queued.body))
  return asset as typeof media_assets.$inferSelect
}
async function lesson(title: string) {
  const result = await admin.call("POST", `/api/admin/courses/${course}/lessons`, { moduleId, title })
  assert.equal(result.status, 201, JSON.stringify(result.body)); return result.body.lesson.id as string
}

test("empty courses remain Draft and cannot be published; legacy transcode endpoints are removed", async () => {
  assert.equal((await admin.call("PATCH", `/api/admin/courses/${course}`, { status: "Published" })).status, 400)
  assert.equal((await admin.call("POST", "/api/admin/courses/video-transcode", { courseId: course, videoKey: "anything" })).status, 404)
})
test("module ownership is enforced by API and database; concurrent inserts have distinct stable IDs and positions", async () => {
  const other = await admin.call("POST", "/api/admin/courses", { title: "Other course", category: "Testing", instructor: "Teacher" })
  const mismatch = await admin.call("POST", `/api/admin/courses/${other.body.course.id}/lessons`, { moduleId, title: "Wrong module" })
  assert.equal(mismatch.status, 400)
  await assert.rejects(h.ctx.db.insert(lessons).values({ id: "mismatch", course_id: other.body.course.id, module_id: moduleId, position: 1, title: "Bad", type: "video" }))
  const results = await Promise.all([lesson("Concurrent one"), lesson("Concurrent two")])
  assert.notEqual(results[0], results[1])
  const rows = await h.ctx.db.select().from(lessons).where(eq(lessons.course_id, course))
  assert.equal(new Set(rows.map(r => r.position)).size, rows.length)
})
test("two uploads preserve separate videos; duplicate finalize queues one job; unfinished assets cannot attach", async () => {
  const a = await upload(), b = await upload()
  assert.notEqual(a.source_key, b.source_key)
  assert.equal((await admin.call("POST", `/api/admin/media/${a.id}/finalize`, {})).status, 200)
  const first = await lesson("First video"), second = await lesson("Second video")
  assert.equal((await admin.call("POST", `/api/admin/media/${a.id}/attach`, { lessonId: first })).status, 400)
  const jobs = await Promise.all([claimJob(h.ctx.db), claimJob(h.ctx.db)])
  assert.ok(jobs[0]); assert.ok(jobs[1]); assert.notEqual(jobs[0].id, jobs[1].id)
  for (const job of jobs) {
    assert.ok(job)
    const key = `videos/assets/${job.asset_id}/${job.lease_token}/720p.mp4`
    await h.ctx.storage.put(key, Buffer.from("ready"), "video/mp4")
    assert.equal(await finishJob(h.ctx.db, job, { duration: 10, variants: [{ quality: "720p", key, bytes: 5, height: 720 }], transcript: [], chapters: [] }), true)
  }
  assert.equal((await admin.call("POST", `/api/admin/media/${a.id}/attach`, { lessonId: first })).status, 200)
  const before = await h.ctx.db.query.lessons.findFirst({ where: eq(lessons.id, first) })
  assert.equal((await admin.call("POST", `/api/admin/media/${b.id}/attach`, { lessonId: second })).status, 200)
  const after = await h.ctx.db.query.lessons.findFirst({ where: eq(lessons.id, first) })
  assert.equal(after?.video_url, before?.video_url)
  const secondRow = await h.ctx.db.query.lessons.findFirst({ where: eq(lessons.id, second) })
  assert.notEqual(after?.video_url, secondRow?.video_url)
  assert.equal((await h.ctx.db.select().from(processing_jobs).where(eq(processing_jobs.asset_id, a.id))).length, 1)
})
test("expired worker leases can be reclaimed; stale workers cannot complete; transcription failure is explicit", async () => {
  const asset = await upload()
  const stale = await claimJob(h.ctx.db); assert.ok(stale)
  await h.ctx.db.update(processing_jobs).set({ lease_until: new Date(0) }).where(eq(processing_jobs.id, stale.id))
  const current = await claimJob(h.ctx.db); assert.ok(current); assert.equal(current.id, stale.id); assert.notEqual(current.lease_token, stale.lease_token)
  assert.equal(await finishJob(h.ctx.db, stale, { duration: 1, variants: [{ quality: "720p", key: "stale", bytes: 1, height: 720 }], transcript: [], chapters: [] }), false)
  await h.ctx.db.update(processing_jobs).set({ max_attempts: current.attempts }).where(eq(processing_jobs.id, current.id))
  await failJob(h.ctx.db, current, Object.assign(new Error("no model"), { name: "TranscriptionError" }))
  const failed = await h.ctx.db.query.media_assets.findFirst({ where: eq(media_assets.id, asset.id) })
  assert.equal(failed?.state, "failed"); assert.match(failed?.error ?? "", /Transcription failed/)
  assert.deepEqual(failed?.transcript, [])
})

test("admins see every upload with its processing state; others are refused", async () => {
  const asset = await upload()
  const overview = await admin.call("GET", "/api/admin/media/overview")
  assert.equal(overview.status, 200, JSON.stringify(overview.body))
  const row = overview.body.assets.find((a: { id: string }) => a.id === asset.id)
  assert.equal(row.course_title, "Media course")
  assert.equal(row.state, "queued")
  assert.equal(row.job_state, "queued")
  const student = await h.user()
  assert.equal((await student.call("GET", "/api/admin/media/overview")).status, 403)
})

test("an upload remembers its lesson, and a finished video fills that lesson only while it has no video", async () => {
  const { attachAssetToLesson } = await import("../src/media/attach.js")
  const { media_variants } = await import("../src/db/schema.js")
  const target = await lesson("Auto attach target")
  const ready = async (lessonId?: string) => {
    const r = await admin.call("POST", "/api/admin/media/uploads", { courseId: course, filename: "auto.mp4", contentType: "video/mp4", bytes: 10, lessonId })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    const id = r.body.asset.id as string
    await h.ctx.db.update(media_assets).set({ state: "ready", duration_seconds: 125 }).where(eq(media_assets.id, id))
    await h.ctx.db.insert(media_variants).values({ asset_id: id, quality: "720p", key: `videos/assets/${id}/a/720p.mp4`, bytes: 10, height: 720 })
    return r.body.asset as typeof media_assets.$inferSelect
  }
  const first = await ready(target)
  assert.equal(first.target_lesson_id, target)
  const attached = await attachAssetToLesson(h.ctx.db, first.id, target, first.owner_id, { onlyIfEmpty: true })
  assert.equal(attached?.media_asset_id, first.id)
  assert.equal(attached?.minutes, 3)
  // A second upload for the same lesson waits for an author instead of replacing the video on its own.
  const second = await ready(target)
  assert.equal(await attachAssetToLesson(h.ctx.db, second.id, target, second.owner_id, { onlyIfEmpty: true }), null)
  const [row] = await h.ctx.db.select().from(lessons).where(eq(lessons.id, target))
  assert.equal(row.media_asset_id, first.id)
  // A lesson from somewhere else is refused at upload time.
  const bad = await admin.call("POST", "/api/admin/media/uploads", { courseId: course, filename: "x.mp4", contentType: "video/mp4", bytes: 10, lessonId: "not-a-lesson" })
  assert.equal(bad.status, 400)
})
test("the cleanup sweep deletes expired unverified uploads and superseded video files, and keeps what is in use", async () => {
  const { cleanupSweep } = await import("../src/storage/cleanup.js")
  const { app_state, media_variants, upload_intents } = await import("../src/db/schema.js")
  const owner = (await admin.call("GET", "/api/me")).body.id as string
  const at = (ms: number) => new Date(Date.now() + ms)
  const intent = (name: string, state: string, expires: Date) => ({ key: `submissions/${owner}/cleanup/${name}`, owner_id: owner, bucket: "submissions", content_type: "text/plain", expected_bytes: 1, max_bytes: 10, state, expires_at: expires })
  const uploads = [intent("expired.txt", "pending", at(-2 * 86_400_000)), intent("quarantined.txt", "quarantined", at(-2 * 86_400_000)), intent("verified.txt", "verified", at(-2 * 86_400_000)), intent("open.txt", "pending", at(60_000))]
  await h.ctx.db.insert(upload_intents).values(uploads)
  for (const u of uploads) await h.ctx.storage.put(u.key, Buffer.from("x"), "text/plain")

  const ready = await upload(), busy = await upload()
  const { variantKey } = await import("../src/media/processor.js")
  // The earlier layout (videos/assets/...) and the current one (beside the original) are both swept.
  const current = `videos/assets/${ready.id}/new/720p.mp4`, superseded = `videos/assets/${ready.id}/old/720p.mp4`, running = `videos/assets/${busy.id}/lease/720p.mp4`
  // Readable folders: videos/<course title>/<file name>-<id>/original.mp4, versions beside it.
  assert.match(ready.source_key, /^videos\/[a-z0-9-]+\/lesson-[0-9a-f]{8}\/original\.mp4$/)
  const readyDir = ready.source_key.slice(0, ready.source_key.lastIndexOf("/"))
  const besideCurrent = variantKey(ready.id, ready.source_key, "attempt", 480), besideOld = `${readyDir}/720p.mp4`, besideRunning = variantKey(busy.id, busy.source_key, "lease", 480)
  assert.equal(besideCurrent, `${readyDir}/480p.mp4`)
  await h.ctx.db.insert(media_variants).values([{ asset_id: ready.id, quality: "720p", key: current, bytes: 1, height: 720 }, { asset_id: ready.id, quality: "480p", key: besideCurrent, bytes: 1, height: 480 }])
  await h.ctx.db.update(processing_jobs).set({ state: "processing", lease_token: "lease" }).where(eq(processing_jobs.asset_id, busy.id))
  for (const key of [current, superseded, running, besideCurrent, besideOld, besideRunning]) await h.ctx.storage.put(key, Buffer.from("x"), "video/mp4")
  await h.ctx.db.insert(app_state).values([{ key: "ai:2000-01-01", value: 3, updated_at: new Date(0) }, { key: "ai:cleanup-today", value: 1 }])

  await cleanupSweep(h.ctx)
  const exists = async (key: string) => Boolean(await h.ctx.storage.head(key))
  assert.deepEqual(await Promise.all(uploads.map((u) => exists(u.key))), [false, false, true, true])
  const left = await h.ctx.db.select({ key: upload_intents.key }).from(upload_intents).where(sql`${upload_intents.key} like ${`submissions/${owner}/cleanup/%`}`)
  assert.deepEqual(left.map((r) => r.key).sort(), [uploads[3].key, uploads[2].key].sort())
  assert.deepEqual([await exists(current), await exists(superseded), await exists(running)], [true, false, true])
  assert.deepEqual([await exists(besideCurrent), await exists(besideOld), await exists(besideRunning), await exists(ready.source_key)], [true, false, true, true])
  const counters = await h.ctx.db.select({ key: app_state.key }).from(app_state).where(sql`${app_state.key} like 'ai:%'`)
  assert.deepEqual(counters.map((r) => r.key), ["ai:cleanup-today"])
})
