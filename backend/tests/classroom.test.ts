import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { after, before, test } from "node:test"
import { eq } from "drizzle-orm"
import { createHarness, type TestHarness, type TestUser } from "./helpers.js"
import { approval_requests, batch_teachers, cohort_batches, courses, live_recording_segments, live_sessions, media_assets, processing_jobs, recording_chapters, recording_revisions, recordings, session_attendance, session_invites } from "../src/db/schema.js"
import { admit } from "../src/learning/admission.js"
import { finishClassRecordings, partKey } from "../src/live/recording.js"
import { assembleClassRecording } from "../src/media/assemble.js"
import { claimJob, finishJob } from "../src/media/jobs.js"
import { processMedia, runProcess } from "../src/media/processor.js"

let h: TestHarness, admin: TestUser, teacher: TestUser, cohost: TestUser, student: TestUser, classmate: TestUser, stranger: TestUser
let dir: string
const ids = new Map<TestUser, string>()
const course = "classroom-course", batch = "classroom-batch"

before(async () => {
  h = await createHarness()
  dir = await mkdtemp(path.join(tmpdir(), "qlms-classroom-test-"))
  Object.assign(h.ctx.config, { LIVEKIT_URL: "ws://127.0.0.1:9", LIVEKIT_API_KEY: "qlive_test", LIVEKIT_API_SECRET: "test-secret-that-is-at-least-32-characters" })
  admin = await h.user({ groups: ["admins"] }); teacher = await h.user({ name: "Asha Teacher", groups: ["teachers"] }); cohost = await h.user({ groups: ["teachers"] })
  student = await h.user({ name: "Ravi Learner" }); classmate = await h.user(); stranger = await h.user()
  for (const u of [admin, teacher, cohost, student, classmate, stranger]) ids.set(u, (await u.call("GET", "/api/me")).body.id)
  await h.ctx.db.insert(courses).values({ id: course, code: "CLASSROOM", title: "Classroom testing", category: "AI", instructor: "Teacher", level: "Beginner" })
  await h.ctx.db.insert(cohort_batches).values({ id: batch, name: "Classroom batch", course_id: course, instructor: "Teacher", max_seats: 50, lifecycle: "Running", allow_late_join: true, starts_at: new Date(Date.now() - 86400_000), ends_at: new Date(Date.now() + 86400_000 * 30) })
  await h.ctx.db.insert(batch_teachers).values([teacher, cohost].map((t) => ({ batch_id: batch, teacher_id: ids.get(t)! })))
  for (const s of [student, classmate]) await h.ctx.db.transaction((tx) => admit(tx, { batchId: batch, student: ids.get(s)! }))
})
after(async () => {
  try {
    await h.ctx.db.delete(live_recording_segments); await h.ctx.db.delete(approval_requests); await h.ctx.db.delete(recording_chapters); await h.ctx.db.delete(recording_revisions); await h.ctx.db.delete(recordings)
    await h.ctx.db.delete(processing_jobs); await h.ctx.db.delete(media_assets); await h.ctx.db.delete(session_attendance); await h.ctx.db.delete(live_sessions)
  } finally { await h.close(); await rm(dir, { recursive: true, force: true }) }
})

async function session(over: Partial<typeof live_sessions.$inferInsert> = {}) {
  const id = randomUUID(), now = Date.now()
  await h.ctx.db.insert(live_sessions).values({ id, batch_id: batch, teacher_id: ids.get(teacher)!, occurrence_key: `classroom:${id}`, title: "Loops in Python", status: "Live", actual_start: new Date(now - 60_000), starts_at: new Date(now - 60_000), ends_at: new Date(now + 3600_000), ...over })
  return id
}
const at = (id: string, rest = "") => `/api/sessions/${id}/live-room${rest}`

test("everyone in the class can chat; private messages reach only the two people, and learners write privately to hosts only", async () => {
  const id = await session()
  assert.equal((await student.call("POST", at(id, "/messages"), { kind: "text", body: "Hello" })).status, 200)
  assert.equal((await stranger.call("POST", at(id, "/messages"), { kind: "text", body: "Hello" })).status, 403)
  assert.equal((await student.call("POST", at(id, "/messages"), { kind: "text", body: "psst", to: ids.get(classmate) })).status, 403)
  assert.equal((await teacher.call("POST", at(id, "/messages"), { kind: "text", body: "psst", to: ids.get(stranger) })).status, 404, "only people of this class")
  assert.equal((await student.call("POST", at(id, "/messages"), { kind: "text", body: "Private question", to: ids.get(teacher) })).status, 200)
  const texts = async (u: TestUser) => (await u.call("GET", at(id, "/state"))).body.messages.map((m: { body: string }) => m.body)
  assert.deepEqual(await texts(teacher), ["Hello", "Private question"])
  assert.deepEqual(await texts(student), ["Hello", "Private question"])
  assert.deepEqual(await texts(classmate), ["Hello"])
  assert.deepEqual(await texts(cohost), ["Hello"], "a co-host doesn't see someone else's private message either")
  assert.equal((await stranger.call("GET", at(id, "/state"))).status, 403)
})

test("a teacher shares documents only once an administrator allows it; learners never", async () => {
  const id = await session()
  const ask = { filename: "notes.sql", content_type: "application/sql", bytes: 5 }
  assert.equal((await teacher.call("GET", at(id, "/state"))).body.can_share_files, false)
  assert.equal((await teacher.call("POST", at(id, "/files"), ask)).status, 403)
  assert.equal((await teacher.call("PATCH", `/api/admin/teachers/${ids.get(teacher)}`, { can_share_files: true })).status, 403, "a teacher can't allow themself")
  assert.equal((await admin.call("PATCH", `/api/admin/teachers/${ids.get(teacher)}`, { can_share_files: true })).status, 200)
  assert.equal((await teacher.call("GET", at(id, "/state"))).body.can_share_files, true)

  const { body: { upload } } = await teacher.call("POST", at(id, "/files"), ask)
  assert.equal(upload.headers["Content-Type"], "application/octet-stream", "an unknown type is stored as a plain download")
  const send = { kind: "file", body: "notes.sql", key: upload.key }
  assert.equal((await teacher.call("POST", at(id, "/messages"), send)).status, 400, "nothing uploaded yet")
  await h.ctx.storage.put(upload.key, Buffer.from("hello"), "application/octet-stream")
  assert.equal((await cohost.call("POST", at(id, "/messages"), send)).status, 403)
  assert.equal((await teacher.call("POST", at(await session(), "/messages"), send)).status, 403, "an upload belongs to its class")
  const sent = await teacher.call("POST", at(id, "/messages"), send)
  assert.equal(sent.status, 200, JSON.stringify(sent.body))
  assert.ok(!JSON.stringify(sent.body).includes("class-files/"), "the storage key stays on the server")
  assert.ok((await student.call("GET", at(id, `/messages/${sent.body.message.id}`))).body.url)
  assert.equal((await stranger.call("GET", at(id, `/messages/${sent.body.message.id}`))).status, 403)
  assert.equal((await student.call("POST", at(id, "/files"), ask)).status, 403)
  assert.equal((await admin.call("POST", at(id, "/files"), ask)).status, 200, "administrators always may")

  await admin.call("PATCH", `/api/admin/teachers/${ids.get(teacher)}`, { can_share_files: false })
  assert.equal((await teacher.call("POST", at(id, "/files"), ask)).status, 403, "taken back at once")
})

test("learners share code others can open", async () => {
  const id = await session()
  const sent = await student.call("POST", at(id, "/messages"), { kind: "code", body: "Why is this wrong?", code: "for i in range(3):\n  print(i)", output: "0\n1\n2" })
  assert.equal(sent.status, 200, JSON.stringify(sent.body))
  assert.equal(sent.body.message.lines, 2)
  assert.deepEqual((await classmate.call("GET", at(id, `/messages/${sent.body.message.id}`))).body.code, { source: "for i in range(3):\n  print(i)", output: "0\n1\n2" })
  assert.equal((await student.call("POST", at(id, "/messages"), { kind: "code", body: "Empty", code: "  \n" })).status, 400)
})

test("the waiting room keeps learners out, and unrecorded, until a host lets them in", async () => {
  const id = await session()
  assert.equal((await student.call("PATCH", at(id), { waiting_room: true })).status, 403)
  assert.ok((await classmate.call("POST", at(id))).body.token)
  assert.equal((await teacher.call("PATCH", at(id), { waiting_room: true })).status, 200)
  assert.ok((await classmate.call("POST", at(id))).body.token, "someone already in class doesn't wait")

  const asked = await student.call("POST", at(id))
  assert.equal(asked.body.waiting, true)
  assert.equal(asked.body.token, undefined)
  assert.equal((await student.call("GET", at(id, "/state"))).status, 403)
  assert.equal((await student.call("POST", at(id, "/messages"), { kind: "text", body: "let me in" })).status, 403)
  assert.equal((await h.ctx.db.select().from(session_attendance).where(eq(session_attendance.session_id, id))).length, 1, "waiting isn't attending")
  assert.deepEqual((await teacher.call("GET", at(id, "/waiting"))).body.waiting.map((w: { name: string }) => w.name), ["Ravi Learner"])

  await teacher.call("POST", at(id, "/waiting"), { admit: false, user_id: ids.get(student) })
  assert.equal((await student.call("POST", at(id))).status, 403)
  assert.equal((await student.call("POST", at(id))).body.waiting, true, "they may ask again")
  await teacher.call("POST", at(id, "/waiting"), { admit: true })
  assert.ok((await student.call("POST", at(id))).body.token)

  await teacher.call("POST", at(id, "/moderate"), { action: "remove", identity: ids.get(student) })
  assert.equal((await student.call("POST", at(id))).body.waiting, true, "someone removed has to ask again")
})

test("polls count one changeable vote each and stop when closed; only hosts run them", async () => {
  const id = await session()
  assert.equal((await student.call("POST", at(id, "/polls"), { question: "Ready?", options: ["Yes", "No"] })).status, 403)
  const { body: { id: poll } } = await teacher.call("POST", at(id, "/polls"), { question: "Ready?", options: ["Yes", "No"] })
  assert.equal((await student.call("POST", at(id, `/polls/${poll}/vote`), { choice: 2 })).status, 400)
  for (const [u, choice] of [[student, 0], [classmate, 0], [student, 1]] as const) assert.equal((await u.call("POST", at(id, `/polls/${poll}/vote`), { choice })).status, 200)
  const [seen] = (await student.call("GET", at(id, "/state"))).body.polls
  assert.deepEqual([seen.counts, seen.mine, seen.closed], [[1, 1], 1, false])
  await teacher.call("POST", at(id, `/polls/${poll}/close`))
  assert.equal((await student.call("POST", at(id, `/polls/${poll}/vote`), { choice: 0 })).status, 409)
})

test("the whiteboard is drawn on by hosts, or by everyone when they allow it", async () => {
  const id = await session()
  const draw = (u: TestUser) => u.call("POST", at(id, "/strokes"), { id: randomUUID(), color: "#ff6900", width: 6, points: [0, 0, 5000, 5000] })
  assert.equal((await draw(teacher)).status, 403, "closed")
  await teacher.call("PATCH", at(id), { board: "hosts" })
  assert.equal((await draw(teacher)).status, 200)
  assert.equal((await draw(student)).status, 403)
  await teacher.call("PATCH", at(id), { board: "everyone" })
  assert.equal((await draw(student)).status, 200)
  const strokes = async () => (await classmate.call("GET", at(id, "/state"))).body.strokes.length
  assert.equal(await strokes(), 2)
  await student.call("DELETE", at(id, "/strokes"))
  assert.equal(await strokes(), 1, "undo takes back your own stroke only")
  assert.equal((await student.call("DELETE", at(id, "/strokes?all=true"))).status, 403)
  await teacher.call("DELETE", at(id, "/strokes?all=true"))
  assert.equal(await strokes(), 0)
})

/** Two seconds of a browser-style recording: VP8 and Opus in WebM without a duration, at the given size. */
async function clip(size: string) {
  const file = path.join(dir, `${size}.webm`)
  await runProcess("ffmpeg", ["-nostdin", "-y", "-v", "error", "-f", "lavfi", "-i", `testsrc2=s=${size}:r=10`, "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000", "-t", "2",
    "-c:v", "libvpx", "-b:v", "300k", "-deadline", "realtime", "-c:a", "libopus", "-live", "1", "-f", "webm", file])
  return readFile(file)
}
async function record(u: TestUser, id: string, data: Buffer) {
  const started = await u.call("POST", at(id, "/recording"))
  assert.equal(started.status, 200, JSON.stringify(started.body))
  const half = Math.ceil(data.length / 2)
  for (const [position, bytes] of [data.subarray(0, half), data.subarray(half)].entries()) {
    const part = await u.call("POST", at(id, `/recording/${started.body.id}/parts`), { position, bytes: bytes.length })
    assert.equal(part.status, 200, JSON.stringify(part.body))
    await h.ctx.storage.put(part.body.key, bytes, "video/webm")
  }
  return started.body.id as string
}

test("a class records itself: pieces join after class, get processed and wait for an administrator without anyone pressing anything", async () => {
  const id = await session()
  assert.equal((await teacher.call("POST", at(id))).body.record, true)
  assert.equal((await admin.call("POST", at(id))).body.record, false, "an administrator looking in isn't asked to record")
  assert.equal((await student.call("POST", at(id, "/recording"))).status, 403)
  const first = await record(teacher, id, await clip("320x180"))
  assert.equal((await cohost.call("POST", at(id))).body.record, false, "someone is recording already")
  assert.equal((await cohost.call("POST", at(id, "/recording"))).status, 409)
  assert.equal((await cohost.call("POST", at(id, `/recording/${first}/parts`), { position: 2, bytes: 10 })).status, 403)
  assert.equal((await teacher.call("POST", at(id, `/recording/${first}/parts`), { position: 7, bytes: 10 })).status, 409, "no gaps")
  // The teacher reloads the page: a second stretch, in another window size, whose last piece never arrives.
  const second = await record(teacher, id, await clip("200x240"))
  await teacher.call("POST", at(id, `/recording/${second}/parts`), { position: 2, bytes: 10 })
  await finishClassRecordings(h.ctx)
  assert.equal((await h.ctx.db.select().from(recordings).where(eq(recordings.session_id, id))).length, 0, "not while the class is on")

  await teacher.call("POST", at(id, "/moderate"), { action: "end" })
  assert.equal((await teacher.call("POST", at(id, `/recording/${second}/stop`))).status, 200)
  await finishClassRecordings(h.ctx)
  await finishClassRecordings(h.ctx)
  const [draft] = await h.ctx.db.select().from(recordings).where(eq(recordings.session_id, id))
  assert.equal(draft.status, "Draft")
  assert.equal((await teacher.call("POST", at(id, `/recording/${second}/parts`), { position: 3, bytes: 10 })).status, 409)

  const job = await claimJob(h.ctx.db)
  assert.equal(job?.asset_id, draft.asset_id)
  const [asset] = await h.ctx.db.select().from(media_assets).where(eq(media_assets.id, draft.asset_id))
  await assembleClassRecording(h.ctx.db, h.ctx.storage, h.ctx.config, asset)
  const [segment] = await h.ctx.db.select().from(live_recording_segments).where(eq(live_recording_segments.id, first))
  assert.equal(await h.ctx.storage.head(partKey(segment.folder, 0)), null, "the pieces are gone once joined")
  await assembleClassRecording(h.ctx.db, h.ctx.storage, h.ctx.config, asset) // a retried job finds the joined file
  const joined = path.join(dir, "joined.mkv")
  await runProcess("ffmpeg", ["-nostdin", "-y", "-v", "error", "-i", h.ctx.localStorage!.pathOf(asset.source_key), "-c", "copy", joined])
  const seconds = Number(await runProcess("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", joined]))
  assert.ok(Math.abs(seconds - 4) < 0.5, `both stretches, about 4 seconds: ${seconds}`)

  assert.equal(await finishJob(h.ctx.db, job!, { duration: 4, variants: [{ quality: "720p", key: `videos/x/${id}/720p.mp4`, bytes: 5, height: 720 }], transcript: [], chapters: [] }), true)
  const waiting = (await admin.call("GET", "/api/admin/approvals?state=Pending")).body.approvals.filter((a: { recording_id: string }) => a.recording_id === draft.id)
  assert.equal(waiting.length, 1)
  assert.equal(waiting[0].requested_by_name, "Asha Teacher")
  const approved = await admin.call("POST", `/api/admin/approvals/${waiting[0].id}/approve`, {})
  assert.equal(approved.status, 200, JSON.stringify(approved.body))
  assert.equal(approved.body.recording.status, "Published")
})

test("a class without a batch is recorded, approved and watched by its invited learners only; closing the browser still saves it", async () => {
  const past = Date.now() - 3 * 3600_000
  const id = await session({ batch_id: null, teacher_id: null })
  await h.ctx.db.insert(session_invites).values({ session_id: id, user_id: ids.get(student)! })
  assert.equal((await admin.call("POST", at(id))).body.record, true)
  await record(admin, id, await clip("320x180"))
  // Nobody ended the class: its time passed and the recorder went quiet.
  await h.ctx.db.update(live_sessions).set({ starts_at: new Date(past - 3600_000), ends_at: new Date(past) }).where(eq(live_sessions.id, id))
  await h.ctx.db.update(live_recording_segments).set({ last_seen_at: new Date(past) }).where(eq(live_recording_segments.session_id, id))
  await finishClassRecordings(h.ctx)
  const [ended] = await h.ctx.db.select().from(live_sessions).where(eq(live_sessions.id, id))
  assert.equal(ended.status, "Ended")
  const job = await claimJob(h.ctx.db)
  assert.equal(await finishJob(h.ctx.db, job!, { duration: 2, variants: [{ quality: "720p", key: `videos/x/${id}/720p.mp4`, bytes: 5, height: 720 }], transcript: [], chapters: [] }), true)
  const request = (await admin.call("GET", "/api/admin/approvals?state=Pending")).body.approvals.find((a: { session_id: string }) => a.session_id === id)
  assert.equal(request?.batch_name, "Live class")
  assert.equal((await student.call("GET", `/api/recordings?session_id=${id}`)).body.recordings.length, 0, "not before approval")
  const approved = await admin.call("POST", `/api/admin/approvals/${request.id}/approve`, {})
  assert.equal(approved.status, 200, JSON.stringify(approved.body))
  const [replay] = (await student.call("GET", `/api/recordings?session_id=${id}`)).body.recordings
  assert.ok(replay)
  assert.equal((await student.call("POST", `/api/recordings/${replay.id}/playback`)).status, 200)
  assert.equal((await classmate.call("GET", `/api/recordings?session_id=${id}`)).body.recordings.length, 0)
  assert.equal((await classmate.call("POST", `/api/recordings/${replay.id}/playback`)).status, 403)
})

test("a recording whose window changed size part-way still becomes a video", async () => {
  await clip("320x180"); await clip("200x240")
  const list = path.join(dir, "list.txt"), out = path.join(dir, "resized.webm")
  await writeFile(list, ["320x180", "200x240"].map((s) => `file '${path.join(dir, `${s}.webm`).replaceAll("\\", "/")}'`).join("\n"))
  await runProcess("ffmpeg", ["-nostdin", "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", list, "-map", "0:v", "-c", "copy", "-f", "webm", out])
  await h.ctx.storage.put("videos/resized/clip/original.webm", await readFile(out), "video/webm")
  const result = await processMedia(h.ctx.storage, { ...h.ctx.config, MEDIA_TEMP_BUDGET_BYTES: 64 * 1024 * 1024, MEDIA_JOB_TIMEOUT_SECONDS: 40 }, "resized", "videos/resized/clip/original.webm", "attempt")
  assert.equal(result.variants.length, 2)
  assert.ok(result.duration > 3)
})
