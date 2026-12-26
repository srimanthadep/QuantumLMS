import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { after, afterEach, before, test } from "node:test"
import { eq } from "drizzle-orm"
import { createHarness, type TestHarness } from "./helpers.js"
import { batch_teachers, cohort_batches, live_sessions } from "../src/db/schema.js"
import { admit } from "../src/learning/admission.js"
import { classEmail, classEmailSweep, type ClassDue } from "../src/live/classEmails.js"

let h: TestHarness, teacherMail: string, learnerMails: string[]
const batch = "class-email-batch", realFetch = globalThis.fetch
type Sent = { to: string[]; subject: string; html: string; text: string }
let requests: Sent[][] = []
/** Stands in for Resend; `reject` answers like a batch holding that bad address. */
function resend(status = 200, reject?: string) {
  requests = []
  globalThis.fetch = (async (_url: unknown, init: RequestInit) => {
    const emails = JSON.parse(String(init.body)) as Sent[]
    if (status === 200 && reject && emails.some((e) => e.to[0] === reject)) return new Response("{}", { status: 422 })
    if (status === 200) requests.push(emails)
    return new Response("{}", { status })
  }) as typeof fetch
}
const sentTo = () => requests.flat().map((e) => e.to[0]).sort()
async function addClass(minutes: number, status = "Scheduled") {
  const id = randomUUID(), start = Date.now() + minutes * 60_000
  await h.ctx.db.insert(live_sessions).values({ id, batch_id: batch, teacher_id: teacherId, occurrence_key: `mail:${id}`, title: "Attention <explained>", starts_at: new Date(start), ends_at: new Date(start + 90 * 60_000), status })
  return id
}
let teacherId: string

before(async () => {
  h = await createHarness()
  Object.assign(h.ctx.config, { RESEND_API_KEY: "re_test", corsOrigins: ["https://lms.example.test"] })
  const teacher = await h.user({ name: "Asha Teacher", groups: ["teachers"] }), learners = [await h.user({ name: "Ravi Learner" }), await h.user({ name: "Mina Learner" })], outsider = await h.user()
  await outsider.call("GET", "/api/me")
  const t = (await teacher.call("GET", "/api/me")).body, ls = await Promise.all(learners.map(async (l) => (await l.call("GET", "/api/me")).body))
  teacherId = t.id; teacherMail = t.email; learnerMails = ls.map((l) => l.email)
  await h.ctx.db.insert(cohort_batches).values({ id: batch, name: "Email batch", instructor: "Asha Teacher", lifecycle: "Scheduled", starts_at: new Date(Date.now() - 3600_000), ends_at: new Date("2030-07-01T00:00:00Z") })
  await h.ctx.db.insert(batch_teachers).values({ batch_id: batch, teacher_id: t.id })
  for (const l of ls) await h.ctx.db.transaction((tx) => admit(tx, { batchId: batch, student: l.id }))
})
afterEach(async () => { globalThis.fetch = realFetch; await h.ctx.db.delete(live_sessions).where(eq(live_sessions.batch_id, batch)) })
after(() => h.close())

test("everyone in the batch gets one email in the last 30 minutes, and nobody else does", async () => {
  resend()
  await addClass(31); await addClass(10, "Cancelled")
  assert.equal(await classEmailSweep(h.ctx), 0, "too early, or cancelled")
  const id = await addClass(29)
  assert.equal(await classEmailSweep(h.ctx), 3)
  assert.deepEqual(sentTo(), [teacherMail, ...learnerMails].sort())
  assert.equal(await classEmailSweep(h.ctx), 0, "a second sweep sends nothing")
  const mail = requests.flat().find((e) => e.to[0] === learnerMails[0])!
  for (const part of ["Email batch", "Asha Teacher", "90 minutes", `https://lms.example.test/live/${id}`]) assert.ok(mail.html.includes(part) && mail.text.includes(part), part)
  assert.ok(!mail.html.includes("<explained>"), "class names are escaped")
  await h.ctx.db.update(live_sessions).set({ starts_at: new Date(Date.now() + 20 * 60_000) }).where(eq(live_sessions.id, id))
  assert.equal(await classEmailSweep(h.ctx), 3, "a class moved to a new time is announced again")
})

test("a failed send is retried, and one bad address doesn't stop the others", async () => {
  await addClass(15)
  resend(403)
  await assert.rejects(classEmailSweep(h.ctx), /403/)
  resend(200, learnerMails[0])
  assert.equal(await classEmailSweep(h.ctx), 2)
  assert.deepEqual(sentTo(), [teacherMail, learnerMails[1]].sort())
  assert.equal(await classEmailSweep(h.ctx), 0, "the bad address isn't tried again")
})

test("times are shown in the class's own time zone", () => {
  const s: ClassDue = { id: "s1", title: "LiveTest", starts_at: new Date("2030-01-05T04:30:00Z"), ends_at: new Date("2030-01-05T06:00:00Z"), timezone: "Asia/Kolkata", batch_name: "TestBatch", course_title: null, teacher_name: "Asha", join_before_minutes: 15 }
  const mail = classEmail(s, { email: "a@example.test", full_name: "Ravi", role: "Student" }, "Q <q@example.test>", "https://lms.example.test")
  assert.equal(mail.subject, "Starts at 10:00 AM: LiveTest (TestBatch)")
  assert.match(mail.text, /Time: 10:00 AM – 11:30 AM IST/); assert.match(mail.text, /Doors open: 9:45 AM IST/); assert.ok(!mail.text.includes("Course:"))
})
