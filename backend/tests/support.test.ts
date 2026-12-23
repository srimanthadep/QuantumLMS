import assert from "node:assert/strict"
import { after, before, describe, test } from "node:test"
import { sql } from "drizzle-orm"
import { createHarness, type TestHarness, type TestUser } from "./helpers.js"

let h: TestHarness
let student: TestUser
let studentId: string
let support: TestUser

before(async () => {
  h = await createHarness()
  student = await h.user({ name: "Support Test Student" })
  studentId = (await student.call("GET", "/api/student/profile")).body.id
  const ticket = await student.call("POST", "/api/student/support/tickets", {
    category: "General", subject: "Isolated support fixture", description: "A ticket created by this test suite.", priority: "Low",
  })
  assert.equal(ticket.status, 200)
  support = await h.user({ name: "Support Agent Neha", groups: ["support"] })
})

after(async () => {
  await h.close()
})

describe("support API access control", () => {
  test("unauthenticated requests are refused with 401", async () => {
    const res = await h.app.inject({ method: "GET", url: "/api/support/tickets" })
    assert.equal(res.statusCode, 401)
  })

  test("students cannot access support staff endpoints", async () => {
    const res = await student.call("GET", "/api/support/tickets")
    assert.equal(res.status, 403)
  })
})

describe("support tickets workflow", () => {
  let createdTicketId: string

  test("support staff can view ticket stats", async () => {
    const res = await support.call("GET", "/api/support/stats")
    assert.equal(res.status, 200)
    assert.ok(typeof res.body.total === "number")
    assert.ok(typeof res.body.open === "number")
    assert.ok(typeof res.body.inProgress === "number")
    assert.ok(typeof res.body.resolved === "number")
    assert.ok(typeof res.body.closed === "number")
  })

  test("support staff can list all tickets with student info and replies", async () => {
    const res = await support.call("GET", "/api/support/tickets")
    assert.equal(res.status, 200)
    assert.ok(Array.isArray(res.body.tickets))
    assert.ok(res.body.tickets.length > 0)

    const first = res.body.tickets[0]
    assert.ok(first.id)
    assert.ok(first.subject)
    assert.ok(first.student)
    assert.ok(first.student.full_name)
    assert.ok(Array.isArray(first.replies))
  })

  test("support staff find students by name or email for a new ticket", async () => {
    const byName = await support.call("GET", `/api/support/students?q=${encodeURIComponent("support test stud")}`)
    assert.equal(byName.status, 200)
    assert.ok(byName.body.students.some((s: { id: string }) => s.id === studentId))
    const byEmail = await support.call("GET", `/api/support/students?q=${encodeURIComponent(student.email.toUpperCase())}`)
    assert.deepEqual(byEmail.body.students.map((s: { id: string }) => s.id), [studentId])
    assert.equal((await student.call("GET", "/api/support/students?q=a")).status, 403)
  })

  test("a staff-created ticket needs an existing student", async () => {
    const ticket = { subject: "Ticket without a learner", description: "This ticket names no student and must be refused." }
    assert.equal((await support.call("POST", "/api/support/tickets", ticket)).status, 400)
    assert.equal((await support.call("POST", "/api/support/tickets", { ...ticket, student_id: "00000000-0000-4000-8000-000000000000" })).status, 404)
  })

  test("support staff can create a new ticket", async () => {
    const res = await support.call("POST", "/api/support/tickets", {
      student_id: studentId,
      category: "Technical Support",
      subject: "Test Issue with Sandbox Container Timeout",
      description: "Learner reported sandbox container timing out after 10 minutes of active inference running.",
      priority: "High",
    })
    assert.equal(res.status, 200, JSON.stringify(res.body))
    assert.ok(res.body.ticket)
    assert.ok(res.body.ticket.id.startsWith("TKT-"))
    assert.equal(res.body.ticket.priority, "High")
    assert.equal(res.body.ticket.status, "Open")
    assert.ok(Array.isArray(res.body.replies))
    assert.ok(res.body.replies.length >= 1)
    assert.equal(res.body.student.id, studentId)

    createdTicketId = res.body.ticket.id
  })

  test("support staff can fetch single ticket by id with # prefix handling", async () => {
    const res = await support.call("GET", `/api/support/tickets/${encodeURIComponent("#" + createdTicketId)}`)
    assert.equal(res.status, 200, JSON.stringify(res.body))
    assert.equal(res.body.ticket.id, createdTicketId)
    assert.ok(res.body.student)
    assert.ok(Array.isArray(res.body.replies))
  })

  test("support staff can add a reply to the ticket", async () => {
    const res = await support.call("POST", `/api/support/tickets/${createdTicketId}/replies`, {
      content: "We have provisioned higher RAM quota on your inference pod. Please restart your kernel.",
    })
    assert.equal(res.status, 200)
    assert.equal(res.body.ticket_id, createdTicketId)
    assert.equal(res.body.author_name, "Support Agent Neha")
    assert.equal(res.body.author_role, "Support Team")
  })

  test("support staff can update ticket status, priority, and resolution notes", async () => {
    const res = await support.call("PATCH", `/api/support/tickets/${createdTicketId}`, {
      status: "Resolved",
      priority: "Medium",
      resolution_notes: "Sandbox node restarted and memory limit raised to 16GB.",
      last_update_by: "Support Lead",
    })
    assert.equal(res.status, 200)
    assert.equal(res.body.ticket.status, "Resolved")
    assert.equal(res.body.ticket.priority, "Medium")
    assert.equal(res.body.ticket.resolution_notes, "Sandbox node restarted and memory limit raised to 16GB.")

    // Verify resolution notes created a reply in the ticket
    const replies = res.body.replies
    const resolutionReply = replies.find((r: { content: string }) => r.content.includes("[Resolution Note]"))
    assert.ok(resolutionReply, "Resolution note reply was created")
  })

  test("a transfer request tells the administrators and the learner, and moves nobody", async () => {
    const admin = await h.user({ name: "Request Admin", groups: ["admins"] })
    const batch = await admin.call("POST", "/api/admin/batches", { name: "Evening request batch", start_date: "2031-05-10", end_date: "2031-06-10", timezone: "Asia/Kolkata" })
    const target = batch.body.batch.id as string
    const url = `/api/support/tickets/${createdTicketId}`

    const options = await support.call("GET", `${url}/batches`)
    assert.ok(options.body.targets.some((b: { id: string }) => b.id === target))
    assert.equal((await student.call("POST", `${url}/academic-request`, { kind: "transfer", target_batch_id: target })).status, 403)
    assert.equal((await support.call("POST", `${url}/academic-request`, { kind: "transfer", target_batch_id: "nope" })).status, 404)

    const asked = await support.call("POST", `${url}/academic-request`, { kind: "transfer", target_batch_id: target })
    assert.equal(asked.status, 200, JSON.stringify(asked.body))
    assert.match(asked.body.content, /asked the academic team for a move to Evening request batch/)
    const sent = await h.ctx.db.execute(sql`select o.message from lms.notification_outbox o join lms.users u on u.id = o.recipient_id where o.title = 'Batch transfer requested' and u.full_name = 'Request Admin'`)
    assert.equal(sent.rows.length, 1)
    assert.equal((await admin.call("GET", `/api/admin/batches/${target}/students`)).body.students.length, 0)

    assert.equal((await support.call("POST", `${url}/academic-request`, { kind: "extension", days: 3 })).status, 200)
    assert.equal((await support.call("POST", `${url}/academic-request`, { kind: "extension", days: 90 })).status, 400)
  })
})

