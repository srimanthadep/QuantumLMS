import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { eq, sql } from "drizzle-orm"
import { createHarness, type TestHarness, type TestUser } from "./helpers.js"
import { courses } from "../src/db/schema.js"
import { grantAccess } from "../src/learning/entitlements.js"
import { safeSvg, spendDailyBudget, type Gemini, type GenerateInput } from "../src/ai/gemini.js"

// A fake model: records each request and answers with whatever the test queues.
const calls: GenerateInput[] = []
const answers: string[] = []
const fake: Gemini = { configured: true, async generate(input) { calls.push(input); return answers.shift() ?? "ok" } }

let h: TestHarness, admin: TestUser, student: TestUser, outsider: TestUser, teacher: TestUser, course: string, codeLesson: string

before(async () => {
  h = await createHarness({ ai: fake })
  admin = await h.user({ groups: ["admins"] })
  student = await h.user({ name: "Asha Learner", groups: ["students"] })
  outsider = await h.user({ groups: ["students"] })
  teacher = await h.user({ groups: ["teachers"] })
  const c = await admin.call("POST", "/api/admin/courses", { title: "Neural networks", instructor: "Teacher", category: "Machine Learning" })
  course = c.body.course.id
  const m = await admin.call("POST", `/api/admin/courses/${course}/modules`, { title: "Topic 1" })
  const l = await admin.call("POST", `/api/admin/courses/${course}/lessons`, { moduleId: m.body.module.id, title: "Count params", type: "code" })
  codeLesson = l.body.lesson.id
  await admin.call("PUT", `/api/admin/courses/${course}/lessons/${codeLesson}/code`, { statement: "# Count the parameters", starter: "def f():\n    pass", solution: "def f():\n    return 26  # SECRET" })
  const studentId = (await student.call("GET", "/api/me")).body.id as string
  await h.ctx.db.transaction((tx) => grantAccess(tx, { student: studentId, course, sourceType: "manual", sourceId: "ai-test" }))
})
after(async () => { await h.ctx.db.delete(courses).where(eq(courses.id, course)); await h.close() })

test("Clover answers with the user's role and the lesson they are on, but only for lessons they can open", async () => {
  answers.push("Here is how to think about it.")
  const r = await student.call("POST", "/api/ai/chat", { messages: [{ role: "user", text: "Explain this lesson" }], lessonId: codeLesson })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(r.body.reply, "Here is how to think about it.")
  const system = calls.at(-1)!.system
  assert.match(system, /learner/)
  assert.match(system, /Count the parameters/, "the exercise is in context")
  assert.doesNotMatch(system, /SECRET/, "the reference solution never goes into the chat context")
  assert.equal((await outsider.call("POST", "/api/ai/chat", { messages: [{ role: "user", text: "hi" }], lessonId: codeLesson })).status, 403)
  assert.equal((await student.call("POST", "/api/ai/chat", { messages: [{ role: "model", text: "hi" }] })).status, 400)
})

test("coding hints see the solution server side; only staff draft feedback; only admins draw covers", async () => {
  answers.push("Look at what f returns.")
  const hint = await student.call("POST", `/api/ai/lessons/${codeLesson}/hint`, { code: "def f():\n    pass", results: "0 / 1 checks" })
  assert.equal(hint.status, 200)
  assert.equal(hint.body.hint, "Look at what f returns.")
  assert.match(String(calls.at(-1)!.prompt), /SECRET/, "the model gets the reference solution to give a correct hint")
  assert.match(calls.at(-1)!.system, /never/i)

  assert.equal((await student.call("POST", "/api/ai/feedback-draft", { assessment: "Essay" })).status, 403)
  answers.push("Good structure, Asha.")
  const fb = await teacher.call("POST", "/api/ai/feedback-draft", { assessment: "Essay", learner: "Asha", score: 8, maxScore: 10 })
  assert.equal(fb.status, 200)
  assert.equal(fb.body.feedback, "Good structure, Asha.")

  assert.equal((await teacher.call("POST", `/api/admin/courses/${course}/ai-cover`, {})).status, 403)
  answers.push('<svg viewBox="0 0 10 10"><script>alert(1)</script></svg>', '<svg viewBox="0 0 1280 720"><rect width="1280" height="720" fill="url(#g)"/></svg>')
  const cover = await admin.call("POST", `/api/admin/courses/${course}/ai-cover`, {})
  assert.equal(cover.status, 200, JSON.stringify(cover.body))
  assert.match(cover.body.image, /^\/api\/files\/covers\/[\w-]+\.svg$/)
  const [row] = await h.ctx.db.select({ image: courses.image }).from(courses).where(eq(courses.id, course))
  assert.equal(row.image, cover.body.image, "the course now uses the drawn cover")
  const served = await h.app.inject({ method: "GET", url: cover.body.image })
  assert.equal(served.statusCode, 302, "covers are public, like the catalog")
})

test("daily AI caps hold for each user and for the whole school, counted in the database", async () => {
  const saved = [h.ctx.config.AI_USER_DAILY_REQUESTS, h.ctx.config.AI_DAILY_REQUESTS]
  const chat = (u: TestUser) => u.call("POST", "/api/ai/chat", { messages: [{ role: "user", text: "hi" }] })
  try {
    const capped = await h.user({ groups: ["students"] })
    h.ctx.config.AI_USER_DAILY_REQUESTS = 2
    assert.equal((await chat(capped)).status, 200)
    assert.equal((await chat(capped)).status, 200)
    const over = await chat(capped)
    assert.equal(over.status, 429); assert.equal(over.body.error.code, "ai_daily_limit")
    // A new process has no memory of these calls; the count it reads is the stored one.
    const id = (await capped.call("GET", "/api/me")).body.id as string
    await assert.rejects(spendDailyBudget(h.ctx.db, id, { total: 1_000_000, perUser: 2 }), /today's AI allowance/)

    h.ctx.config.AI_USER_DAILY_REQUESTS = 100
    const day = new Date().toISOString().slice(0, 10)
    const used = await h.ctx.db.execute(sql`select (value)::int as n from lms.app_state where key=${`ai:${day}`}`)
    h.ctx.config.AI_DAILY_REQUESTS = Number(used.rows[0].n) + 1
    const other = await h.user({ groups: ["students"] })
    assert.equal((await chat(other)).status, 200)
    const school = await chat(other)
    assert.equal(school.status, 429); assert.match(school.body.error.message, /whole school/)
  } finally {
    ;[h.ctx.config.AI_USER_DAILY_REQUESTS, h.ctx.config.AI_DAILY_REQUESTS] = saved
  }
})

test("cover drawings with scripts, handlers or outside links are refused", () => {
  assert.ok(safeSvg('<svg><circle r="4" filter="url(#glow)"/></svg>'))
  assert.equal(safeSvg('<svg><script>x</script></svg>'), null)
  assert.equal(safeSvg('<svg onload="x()"></svg>'), null)
  assert.equal(safeSvg('<svg><image href="https://evil.test/a.png"/></svg>'), null)
  assert.equal(safeSvg('<svg><rect fill="url(https://evil.test/x)"/></svg>'), null)
  assert.equal(safeSvg('<svg><foreignObject><div/></foreignObject></svg>'), null)
  assert.equal(safeSvg("no drawing here"), null)
})
