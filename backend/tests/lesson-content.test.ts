import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { eq } from "drizzle-orm"
import { createHarness, type TestHarness, type TestUser } from "./helpers.js"
import { courses, lessons } from "../src/db/schema.js"
import { grantAccess } from "../src/learning/entitlements.js"

let h: TestHarness, admin: TestUser, student: TestUser, outsider: TestUser, course: string, moduleId: string

before(async () => {
  h = await createHarness()
  admin = await h.user({ groups: ["admins"] })
  student = await h.user({ name: "Coding Student", groups: ["students"] })
  outsider = await h.user({ name: "Other Student", groups: ["students"] })
  const c = await admin.call("POST", "/api/admin/courses", { title: "Neural networks", instructor: "Teacher", category: "Testing" })
  assert.equal(c.status, 201); course = c.body.course.id
  const m = await admin.call("POST", `/api/admin/courses/${course}/modules`, { title: "Topic 1" })
  assert.equal(m.status, 201); moduleId = m.body.module.id
  const studentId = (await student.call("GET", "/api/me")).body.id as string
  await h.ctx.db.transaction((tx) => grantAccess(tx, { student: studentId, course, sourceType: "manual", sourceId: "lesson-content-test" }))
})
after(async () => { await h.ctx.db.delete(courses).where(eq(courses.id, course)); await h.close() })

async function lesson(title: string, type: string) {
  const r = await admin.call("POST", `/api/admin/courses/${course}/lessons`, { moduleId, title, type })
  assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body.lesson.id as string
}
const upload = (lessonId: string, filename: string, bytes: Buffer, contentType = "application/octet-stream") =>
  h.app.inject({ method: "POST", url: `/api/admin/courses/${course}/lessons/${lessonId}/content?filename=${encodeURIComponent(filename)}`,
    headers: { authorization: `Bearer ${admin.token}`, "content-type": contentType }, payload: bytes })

test("notes: an uploaded HTML document is served to enrolled learners only", async () => {
  const id = await lesson("Layers notes", "notes")
  assert.equal((await upload(id, "slides.pdf", Buffer.from("%PDF-1.4"))).statusCode, 400, "notes take HTML only")
  const html = "<!doctype html><title>Layers</title><script>document.title='x'</script><h1>Layers</h1>"
  const r = await upload(id, "08-layers.html", Buffer.from(html), "text/html")
  assert.equal(r.statusCode, 200, r.body)
  const seen = await student.call("GET", `/api/lessons/${id}/content`)
  assert.equal(seen.status, 200)
  assert.equal(seen.body.html, html)
  assert.equal((await outsider.call("GET", `/api/lessons/${id}/content`)).status, 403)
})

test("slides: a PDF is stored and streamed back; a non-PDF is refused", async () => {
  const id = await lesson("Layers deck", "slides")
  assert.equal((await upload(id, "deck.pdf", Buffer.from("not a pdf"))).statusCode, 400)
  const pdf = Buffer.from("%PDF-1.4\n% test deck\n")
  const saved = await upload(id, "deck.pdf", pdf, "application/pdf")
  assert.equal(saved.statusCode, 200)
  const [row] = await h.ctx.db.select().from(lessons).where(eq(lessons.id, id))
  assert.equal(row.minutes, 1, "slides take about a minute each")
  const info = await student.call("GET", `/api/lessons/${id}/content`)
  assert.deepEqual([info.body.type, info.body.has_file, info.body.file_name], ["slides", true, "deck.pdf"])
  const file = await h.app.inject({ method: "GET", url: `/api/lessons/${id}/file`, headers: { authorization: `Bearer ${student.token}` } })
  assert.equal(file.statusCode, 200)
  assert.equal(file.headers["content-type"], "application/pdf")
  assert.ok(file.rawPayload.equals(pdf))
  assert.match(String(file.headers["cache-control"]), /private, max-age=/)
  const again = await h.app.inject({ method: "GET", url: `/api/lessons/${id}/file`, headers: { authorization: `Bearer ${student.token}`, "if-none-match": String(file.headers.etag) } })
  assert.equal(again.statusCode, 304, "an unchanged file isn't sent again")
})

test("code: students get the statement and starter but never the solution, and their submissions are scored", async () => {
  const id = await lesson("Layers assignment", "code")
  const saved = await admin.call("PUT", `/api/admin/courses/${course}/lessons/${id}/code`, { statement: "# Count params", starter: "def f():\n    raise NotImplementedError", solution: "def f():\n    return 26" })
  assert.equal(saved.status, 200, JSON.stringify(saved.body))
  const seen = await student.call("GET", `/api/lessons/${id}/content`)
  assert.equal(seen.body.statement, "# Count params")
  assert.equal(seen.body.solution, undefined)
  assert.ok(!JSON.stringify(seen.body).includes("return 26"))

  const sub = await student.call("POST", `/api/lessons/${id}/submissions`, {
    code: "def f():\n    return 26",
    results: { checks: [{ name: "count_params", status: "ok" }, { name: "layer_shapes", status: "fail", message: "expected [(4, 3)]" }], output: "1 of 2" },
  })
  assert.equal(sub.status, 200, JSON.stringify(sub.body))
  assert.deepEqual([sub.body.submission.passed, sub.body.submission.total], [1, 2])
  assert.equal((await student.call("GET", `/api/lessons/${id}/content`)).body.submissions.length, 1)
  assert.equal((await admin.call("POST", `/api/lessons/${id}/submissions`, { code: "x", results: { checks: [] } })).status, 403, "only students submit")
  const review = await admin.call("GET", `/api/admin/courses/${course}/lessons/${id}/submissions`)
  assert.equal(review.body.submissions[0].best, 1)
})
