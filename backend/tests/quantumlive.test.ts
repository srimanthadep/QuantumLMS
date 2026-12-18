import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { after, before, test } from "node:test"
import { eq } from "drizzle-orm"
import { createHarness, type TestHarness, type TestUser } from "./helpers.js"
import { batch_teachers, cohort_batches, courses, live_sessions, session_attendance } from "../src/db/schema.js"
import { admit } from "../src/learning/admission.js"

let h: TestHarness, teacher: TestUser, outsider: TestUser, student: TestUser, stranger: TestUser
let teacherId: string, studentId: string
const course = "qlive-test-course", batch = "qlive-test-batch"
const claims = (jwt: string) => JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString())

before(async () => {
  h = await createHarness()
  // A LiveKit server that refuses connections: room passes are signed locally; host actions that reach it fail softly.
  Object.assign(h.ctx.config, { LIVEKIT_URL: "ws://127.0.0.1:9", LIVEKIT_API_KEY: "qlive_test", LIVEKIT_API_SECRET: "test-secret-that-is-at-least-32-characters" })
  teacher = await h.user({ name: "Asha Teacher", groups: ["teachers"] }); outsider = await h.user({ groups: ["teachers"] })
  student = await h.user({ name: "Ravi Learner" }); stranger = await h.user()
  teacherId = (await teacher.call("GET", "/api/me")).body.id; studentId = (await student.call("GET", "/api/me")).body.id
  const now = Date.now()
  await h.ctx.db.insert(courses).values({ id: course, code: "QLIVE-TEST", title: "QuantumLive testing", category: "AI", instructor: "Teacher", level: "Beginner" }).onConflictDoNothing()
  await h.ctx.db.insert(cohort_batches).values({ id: batch, name: "QuantumLive batch", course_id: course, instructor: "Teacher", max_seats: 50, lifecycle: "Scheduled", starts_at: new Date(now - 3600_000), ends_at: new Date("2030-07-01T00:00:00Z") })
    .onConflictDoUpdate({ target: cohort_batches.id, set: { lifecycle: "Scheduled", starts_at: new Date(now - 3600_000) } })
  await h.ctx.db.insert(batch_teachers).values({ batch_id: batch, teacher_id: teacherId })
  await h.ctx.db.transaction((tx) => admit(tx, { batchId: batch, student: studentId }))
})
after(async () => {
  const ids = (await h.ctx.db.select({ id: live_sessions.id }).from(live_sessions).where(eq(live_sessions.batch_id, batch))).map((s) => s.id)
  for (const id of ids) await h.ctx.db.delete(session_attendance).where(eq(session_attendance.session_id, id))
  await h.ctx.db.delete(live_sessions).where(eq(live_sessions.batch_id, batch))
  // The batch keeps its registration; like the other live tests, it stays in the isolated test database.
  await h.close()
})

async function session(provider: "own_stream" | "zoom_link") {
  const id = randomUUID(), now = Date.now()
  await h.ctx.db.insert(live_sessions).values({ id, batch_id: batch, teacher_id: teacherId, occurrence_key: `qlive:${id}`, title: "Attention, explained", starts_at: new Date(now + 2 * 60_000), ends_at: new Date(now + 3600_000), provider,
    ...(provider === "zoom_link" ? { join_url: "https://us02web.zoom.us/j/123456789" } : {}) })
  return id
}

test("joining a QuantumLive class opens the in-app room; learners get a camera-and-mic pass, the teacher a host pass", async () => {
  const id = await session("own_stream")
  const join = await student.call("POST", `/api/sessions/${id}/join`)
  assert.equal(join.status, 200, JSON.stringify(join.body))
  assert.equal(join.body.url, `/live/${id}`, "no external link: the class is inside the app")

  const learner = await student.call("POST", `/api/sessions/${id}/live-room`)
  assert.equal(learner.status, 200, JSON.stringify(learner.body))
  assert.equal(learner.body.role, "learner")
  const lc = claims(learner.body.token)
  assert.equal(lc.sub, studentId)
  assert.equal(lc.name, "Ravi Learner")
  assert.equal(lc.video.room, `qlive-${id}`)
  assert.equal(lc.video.roomAdmin, undefined, "learners are not hosts")
  assert.equal(lc.video.canUpdateOwnMetadata, false, "learners keep their account name and can't pose as the host")
  assert.ok(!JSON.stringify(lc.video.canPublishSources).includes("screen"), "learners can't share their screen unless the host allows it")
  const [attendance] = await h.ctx.db.select().from(session_attendance).where(eq(session_attendance.session_id, id))
  assert.ok(attendance?.joined_at, "entering the room counts as joining")

  const host = await teacher.call("POST", `/api/sessions/${id}/live-room`)
  assert.equal(host.status, 200, JSON.stringify(host.body))
  assert.equal(host.body.role, "host")
  const hc = claims(host.body.token)
  assert.equal(hc.video.roomAdmin, true)
  assert.ok(JSON.stringify(hc.video.canPublishSources).includes("screen"), "the host can share a screen")
})

test("only people in the exact batch get a pass, Zoom classes stay on Zoom, and only hosts moderate", async () => {
  const id = await session("own_stream")
  assert.equal((await stranger.call("POST", `/api/sessions/${id}/live-room`)).status, 403)
  assert.equal((await outsider.call("POST", `/api/sessions/${id}/live-room`)).status, 403)
  const zoom = await session("zoom_link")
  assert.equal((await teacher.call("POST", `/api/sessions/${zoom}/live-room`)).status, 400)

  assert.equal((await student.call("POST", `/api/sessions/${id}/live-room/moderate`, { action: "end" })).status, 403)
  assert.equal((await outsider.call("POST", `/api/sessions/${id}/live-room/moderate`, { action: "remove", identity: studentId })).status, 403)
  assert.equal((await teacher.call("POST", `/api/sessions/${id}/live-room/moderate`, { action: "fly" })).status, 400)
  const ended = await teacher.call("POST", `/api/sessions/${id}/live-room/moderate`, { action: "end" })
  assert.equal(ended.status, 200, JSON.stringify(ended.body))
})

test("a class scheduled on QuantumLive stores no meeting links", async () => {
  const id = await session("own_stream")
  const r = await teacher.call("PATCH", `/api/sessions/${id}/settings`, { provider: "own_stream", join_url: "https://zoom.us/j/123456789" })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  const [row] = await h.ctx.db.select().from(live_sessions).where(eq(live_sessions.id, id))
  assert.deepEqual([row.provider, row.join_url, row.host_url], ["own_stream", null, null])
})

test("verified attendance comes from the media server's signed reports; unsigned or repeated reports change nothing", async () => {
  const { AccessToken } = await import("livekit-server-sdk")
  const { createHash } = await import("node:crypto")
  const id = await session("own_stream")
  await student.call("POST", `/api/sessions/${id}/live-room`)
  const send = async (event: Record<string, unknown>, signed = true) => {
    const body = JSON.stringify({ id: randomUUID(), createdAt: String(Math.floor(Date.now() / 1000)), room: { name: `qlive-${id}` }, ...event })
    const headers: Record<string, string> = { "content-type": "application/webhook+json" }
    if (signed) {
      const at = new AccessToken(h.ctx.config.LIVEKIT_API_KEY, h.ctx.config.LIVEKIT_API_SECRET)
      at.sha256 = createHash("sha256").update(body).digest("base64")
      headers.authorization = await at.toJwt()
    }
    return h.app.inject({ method: "POST", url: "/api/quantumlive/webhook", headers, payload: body })
  }
  const joinedAt = Math.floor(Date.now() / 1000) - 600
  const joined = { event: "participant_joined", participant: { identity: studentId, name: "Ravi Learner", joinedAt: String(joinedAt) } }
  assert.equal((await send(joined, false)).statusCode, 401, "unsigned reports are refused")
  assert.equal((await send(joined)).statusCode, 200)
  assert.equal((await send(joined)).statusCode, 200, "a repeated delivery is harmless")
  assert.equal((await send({ event: "participant_left", participant: { identity: studentId } })).statusCode, 200)

  const r = await teacher.call("GET", `/api/sessions/${id}/attendance`)
  assert.equal(r.status, 200)
  assert.equal(r.body.verified, true)
  const me = r.body.records.find((x: { student_id: string }) => x.student_id === studentId)
  assert.equal(me.stays, 1, "one stay, not two")
  assert.ok(Math.abs(me.present_seconds - 600) < 30, `about ten minutes in class, got ${me.present_seconds}s`)
  assert.equal(me.in_class, false)
})

test("ending a QuantumLive class from the sessions list also closes its room, so nobody is left in a class they can't rejoin", async () => {
  const { createServer } = await import("node:http")
  const calls: string[] = []
  const fake = createServer((req, res) => {
    calls.push(req.url ?? "")
    res.writeHead(200, { "content-type": "application/json" }).end("{}")
  })
  await new Promise<void>((done) => fake.listen(0, "127.0.0.1", done))
  const previous = h.ctx.config.LIVEKIT_URL
  h.ctx.config.LIVEKIT_URL = `ws://127.0.0.1:${(fake.address() as { port: number }).port}`
  try {
    const id = await session("own_stream")
    assert.equal((await teacher.call("POST", `/api/sessions/${id}/live-room`)).status, 200)
    const ended = await teacher.call("POST", `/api/sessions/${id}/action`, { action: "end" })
    assert.equal(ended.status, 200, JSON.stringify(ended.body))
    assert.equal(ended.body.status, "Ended")
    assert.ok(calls.some((u) => u.includes("DeleteRoom")), `the room was closed (calls: ${calls.join(", ")})`)
  } finally {
    h.ctx.config.LIVEKIT_URL = previous
    fake.close()
  }
})
