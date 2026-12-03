import assert from "node:assert/strict"
import { after, before, describe, test } from "node:test"
import { createHarness, type TestHarness, type TestUser } from "./helpers.js"

let h: TestHarness
let admin: TestUser
let student: TestUser

before(async () => {
  h = await createHarness()
  student = await h.user({ name: "Student Kavya", groups: ["students"] })
  admin = await h.user({ name: "Admin Vikram", groups: ["admins"] })
})

after(async () => {
  await h.close()
})

describe("admin operations API access control", () => {
  test("students cannot access admin operations (403)", async () => {
    const res = await student.call("GET", "/api/admin/batches")
    assert.equal(res.status, 403)
  })
})

describe("admin operations workflow", () => {
  test("admin can list batches", async () => {
    const res = await admin.call("GET", "/api/admin/batches")
    assert.equal(res.status, 200)
    assert.ok(Array.isArray(res.body.batches))
  })

  test("admin can list faculty teachers", async () => {
    const res = await admin.call("GET", "/api/admin/teachers")
    assert.equal(res.status, 200)
    assert.ok(Array.isArray(res.body.teachers))
  })

  test("admin lists students a page at a time, searched and filtered on the server, with counts over everyone", async () => {
    const zubin = await h.user({ name: "Student Zubin Pagewise", groups: ["students"] })
    await student.call("GET", "/api/me"); await zubin.call("GET", "/api/me")
    const page = await admin.call("GET", "/api/admin/students?limit=1")
    assert.equal(page.status, 200)
    assert.equal(page.body.students.length, 1)
    assert.ok(page.body.total >= 2)
    const found = await admin.call("GET", `/api/admin/students?q=${encodeURIComponent("ZUBIN page")}`)
    assert.deepEqual(found.body.students.map((s: { email: string }) => s.email), [zubin.email])
    assert.equal(found.body.total, 1)
    assert.equal((await admin.call("GET", "/api/admin/students?q=100%25_")).body.total, 0, "LIKE wildcards in a search are literal")
    assert.equal((await admin.call("GET", "/api/admin/students?q=zubin&status=Disabled")).body.total, 0)
    const count = async (filter: string) => (await admin.call("GET", `/api/admin/students?q=zubin&enrollment=${filter}`)).body.total as number
    assert.equal(await count("access") + await count("no-access"), 1, "access filters split the matches")
    assert.equal(await count("batch") + await count("no-batch"), 1, "batch filters split the matches")
    assert.equal((await admin.call("GET", "/api/admin/students?limit=201")).status, 400, "pages are capped")
    const newest = await admin.call("GET", "/api/admin/students?sort=newest&limit=1")
    assert.equal(newest.body.students[0].email, zubin.email)
    const { summary } = (await admin.call("GET", "/api/admin/students/summary")).body
    assert.equal(summary.total, page.body.total)
    assert.equal(summary.growth.length, 8)
    assert.equal(summary.growth[7], summary.total)
    assert.ok(summary.joined_30d >= 2)
  })

  test("admin can view orders list", async () => {
    const res = await admin.call("GET", "/api/admin/orders")
    assert.equal(res.status, 200)
    assert.ok(Array.isArray(res.body.orders))
  })

  test("unconfigured refunds cannot report success", async () => {
    const res = await admin.call("POST", "/api/admin/orders/ord-123/refund", { reason: "Requested refund" })
    assert.equal(res.status, 503)
    assert.equal(res.body.error.code, "payments_unavailable")
  })

  test("admin can read and patch settings", async () => {
    const getRes = await admin.call("GET", "/api/admin/settings")
    assert.equal(getRes.status, 200)
    assert.ok(getRes.body.settings)

    const patchRes = await admin.call("PATCH", "/api/admin/settings", {
      name: "Quantum Institute of Advanced AI",
    })
    assert.equal(patchRes.status, 200)
    assert.equal(patchRes.body.settings.name, "Quantum Institute of Advanced AI")
  })
})

