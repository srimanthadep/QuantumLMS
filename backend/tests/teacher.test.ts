import { eq } from "drizzle-orm"
import { assignment_submissions, assignments, course_teachers, batch_students, batch_teachers, cohort_batches, enrollments, live_sessions } from "../src/db/schema.js"
import assert from "node:assert/strict"
import { after, before, describe, test } from "node:test"
import { createHarness, type TestHarness, type TestUser } from "./helpers.js"

let h: TestHarness
let student: TestUser
let teacher: TestUser

before(async () => {
  h = await createHarness()
  student = await h.user({ name: "Student Maya", groups: ["students"] })
  teacher = await h.user({ name: "Teacher Shanmuk", groups: ["teachers"] })
  const profile = await teacher.call("GET", "/api/me")
  await h.ctx.db.insert(course_teachers).values({ course_id: "c-1", teacher_id: profile.body.id })
  await h.ctx.db.insert(cohort_batches).values({ id: "teacher-dated-batch", course_id: "c-1", name: "Dated batch", instructor: "Teacher", max_seats: 10, starts_at: new Date("2030-01-01T00:00:00Z"), ends_at: new Date("2030-07-01T00:00:00Z") })
  await h.ctx.db.insert(batch_teachers).values({ batch_id: "teacher-dated-batch", teacher_id: profile.body.id })
})

after(async () => {
  await h.ctx.db.delete(live_sessions).where(eq(live_sessions.batch_id, "teacher-dated-batch"))
  await h.close()
})

describe("teacher batches", () => {
  test("a teacher sees only the batches assigned to them, with roster size and teachers", async () => {
    await h.ctx.db.insert(cohort_batches).values({ id: "teacher-other-batch", course_id: "c-1", name: "Someone else's batch", instructor: "Other", max_seats: 10 })
    try {
      const res = await teacher.call("GET", "/api/teacher/batches")
      assert.equal(res.status, 200)
      const ids = res.body.batches.map((b: { id: string }) => b.id)
      assert.ok(ids.includes("teacher-dated-batch"))
      assert.ok(!ids.includes("teacher-other-batch"))
      const mine = res.body.batches.find((b: { id: string }) => b.id === "teacher-dated-batch")
      assert.deepEqual(mine.teachers, ["Teacher Shanmuk"])
      assert.equal(mine.learners, 0)
      assert.equal(mine.next_session, null)
      assert.equal((await student.call("GET", "/api/teacher/batches")).status, 403)
    } finally {
      await h.ctx.db.delete(cohort_batches).where(eq(cohort_batches.id, "teacher-other-batch"))
    }
  })

  test("a teacher opens an assigned batch with its learners, and a learner's 360 without payments", async () => {
    const maya = (await student.call("GET", "/api/me")).body.id as string
    const outsider = await h.user({ name: "Student Elsewhere", groups: ["students"] })
    const outsiderId = (await outsider.call("GET", "/api/me")).body.id as string
    // New students join the starter course this teacher teaches; this one must share nothing with the teacher.
    await h.ctx.db.delete(enrollments).where(eq(enrollments.student_id, outsiderId))
    await h.ctx.db.insert(cohort_batches).values({ id: "teacher-other-batch", course_id: "c-1", name: "Someone else's batch", instructor: "Other", max_seats: 10 })
    await h.ctx.db.insert(batch_students).values({ batch_id: "teacher-dated-batch", student_id: maya })
    try {
      const res = await teacher.call("GET", "/api/teacher/batches/teacher-dated-batch")
      assert.equal(res.status, 200, JSON.stringify(res.body))
      assert.equal(res.body.batch.name, "Dated batch")
      assert.deepEqual(res.body.teachers.map((t: { name: string }) => t.name), ["Teacher Shanmuk"])
      assert.deepEqual(res.body.students.map((s: { id: string }) => s.id), [maya])
      // Batches the teacher isn't assigned to don't exist for them.
      assert.equal((await teacher.call("GET", "/api/teacher/batches/teacher-other-batch")).status, 404)

      const profile = await teacher.call("GET", `/api/teacher/students/${maya}/360`)
      assert.equal(profile.status, 200, JSON.stringify(profile.body))
      assert.equal(profile.body.student.name, "Student Maya")
      assert.deepEqual(profile.body.batches.map((b: { id: string }) => b.id), ["teacher-dated-batch"])
      assert.deepEqual(profile.body.payments, [])
      assert.equal(profile.body.totals.paid, 0)
      // A learner the teacher doesn't teach stays private.
      assert.equal((await teacher.call("GET", `/api/teacher/students/${outsiderId}/360`)).status, 404)
    } finally {
      await h.ctx.db.delete(batch_students).where(eq(batch_students.batch_id, "teacher-dated-batch"))
      await h.ctx.db.delete(cohort_batches).where(eq(cohort_batches.id, "teacher-other-batch"))
    }
  })
})

describe("teacher API access control", () => {
  test("unauthenticated requests are refused with 401", async () => {
    const res = await h.app.inject({ method: "GET", url: "/api/teacher/classes" })
    assert.equal(res.statusCode, 401)
  })

  test("students cannot access teacher endpoints (403)", async () => {
    const res = await student.call("GET", "/api/teacher/classes")
    assert.equal(res.status, 403)
  })
})

describe("teacher workflow", () => {
  test("a teacher raises a support ticket, the desk answers it, and only they can follow it", async () => {
    const desk = await h.user({ name: "Desk Agent", groups: ["support"] })
    const created = await teacher.call("POST", "/api/teacher/support/tickets", { category: "Live Class", subject: "Studio has no audio", description: "Learners can't hear me in the live studio.", priority: "High" })
    assert.equal(created.status, 200, JSON.stringify(created.body))
    const id = created.body.ticket.id
    const listed = (await desk.call("GET", "/api/support/tickets")).body.tickets.find((t: { id: string }) => t.id === id)
    assert.equal(listed.student.full_name, "Teacher Shanmuk")
    assert.equal(listed.student.batch, "Teacher")
    assert.equal((await desk.call("POST", `/api/support/tickets/${id}/replies`, { content: "Check the microphone permission." })).status, 200)
    const mine = await teacher.call("GET", "/api/teacher/support/tickets")
    assert.deepEqual(mine.body.replies.filter((r: { ticket_id: string }) => r.ticket_id === id).map((r: { author_name: string }) => r.author_name), ["Teacher Shanmuk", "Desk Agent"])
    assert.equal((await teacher.call("POST", `/api/teacher/support/tickets/${id}/replies`, { content: "That fixed it, thanks." })).status, 200)
    const other = await h.user({ name: "Other Teacher", groups: ["teachers"] })
    assert.equal((await other.call("GET", "/api/teacher/support/tickets")).body.tickets.length, 0)
    assert.equal((await other.call("POST", `/api/teacher/support/tickets/${id}/replies`, { content: "Not mine" })).status, 404)
  })

  test("teacher can list live classes", async () => {
    const res = await teacher.call("GET", "/api/teacher/classes")
    assert.equal(res.status, 200)
    assert.ok(Array.isArray(res.body.classes))
  })

  test("teacher can schedule a live class", async () => {
    const res = await teacher.call("POST", "/api/teacher/classes", {
      title: "Advanced PyTorch & CUDA Tuning",
      course_id: "c-1",
      batch_id: "teacher-dated-batch", date: "2030-01-05", local_start: "11:00", duration_minutes: 90, timezone: "Asia/Kolkata",
      provider: "meet_link", join_url: "https://meet.google.com/abc-defg-hij",
    })
    assert.equal(res.status, 200)
    assert.ok(res.body.classSession)
    assert.equal(res.body.classSession.title, "Advanced PyTorch & CUDA Tuning")
  })

  test("teacher can view doubts list", async () => {
    const res = await teacher.call("GET", "/api/teacher/doubts")
    assert.equal(res.status, 200)
    assert.ok(Array.isArray(res.body.doubts))
  })

  test("teacher can view campus calendar", async () => {
    const res = await teacher.call("GET", "/api/teacher/calendar")
    assert.equal(res.status, 200)
    assert.ok(Array.isArray(res.body.events))
  })

  test("teacher can fetch enrolled student roster", async () => {
    const res = await teacher.call("GET", "/api/teacher/students")
    assert.equal(res.status, 200)
    assert.ok(Array.isArray(res.body.students))
    for (const s of res.body.students) {
      assert.equal(typeof s.pending_assignments, "number")
      assert.ok(Array.isArray(s.course_ids))
      for (const key of ["progress", "average_score", "attendance_rate"]) assert.ok(s[key] === null || (s[key] >= 0 && s[key] <= 100), key)
    }
  })

  test("teacher can fetch teaching analytics KPIs", async () => {
    const res = await teacher.call("GET", "/api/teacher/analytics")
    assert.equal(res.status, 200)
    assert.ok(res.body.analytics)
    assert.ok(typeof res.body.analytics.total_students === "number")
    assert.ok(typeof res.body.analytics.total_courses === "number")
    assert.equal(res.body.weeks.length, 8)
    assert.deepEqual(res.body.courses.map((c: { course_id: string }) => c.course_id), ["c-1"])
    // Another teacher's course can't be asked for by id.
    assert.equal((await teacher.call("GET", "/api/teacher/analytics?course_id=c-2")).status, 403)
  })

  test("teacher analytics average only released results of the teacher's own learners", async () => {
    const mine = (await student.call("GET", "/api/student/profile")).body.id
    const other = await h.user({ name: "Other learner", groups: ["students"] })
    const otherId = (await other.call("GET", "/api/student/profile")).body.id
    await h.ctx.db.insert(enrollments).values({ course_id: "c-1", student_id: mine }).onConflictDoNothing()
    await h.ctx.db.delete(enrollments).where(eq(enrollments.student_id, otherId))
    await h.ctx.db.insert(assignments).values({ id: "teacher-analytics-a", course_id: "c-1", title: "Analytics fixture", max_marks: 50, due_at: new Date() })
    try {
      await h.ctx.db.insert(assignment_submissions).values([
        { student_id: mine, assignment_id: "teacher-analytics-a", status: "Graded", score: 40, graded_at: new Date() },
        { student_id: otherId, assignment_id: "teacher-analytics-a", status: "Graded", score: 5, graded_at: new Date() },
      ])
      const row = (await teacher.call("GET", "/api/teacher/analytics?course_id=c-1")).body.assignments.find((a: { id: string }) => a.id === "teacher-analytics-a")
      assert.equal(row.average, 80)
      assert.equal(row.graded, 1)
    } finally {
      await h.ctx.db.delete(assignments).where(eq(assignments.id, "teacher-analytics-a"))
    }
  })
})

