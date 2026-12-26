import { buildApp } from "../src/app.js"
import assert from "node:assert/strict"
import { after, before, describe, test } from "node:test"
import { randomUUID } from "node:crypto"
import { eq } from "drizzle-orm"
import { SignJWT, generateKeyPair } from "jose"
import { usernamesFor } from "../src/auth/accounts.js"
import { users } from "../src/db/schema.js"
import { createHarness, type TestHarness } from "./helpers.js"

let h: TestHarness
before(async () => {
  h = await createHarness()
})
after(async () => {
  await h.close()
})

const get = (url: string, token?: string) => h.app.inject({ method: "GET", url, headers: token ? { authorization: `Bearer ${token}` } : {} })

describe("health", () => {
  test("reports the database as reachable", async () => {
    const res = await get("/api/health")
    assert.equal(res.statusCode, 200)
    assert.equal(res.json().ok, true)
  })
})

describe("access tokens", () => {
  test("requests without a token are refused", async () => {
    const res = await get("/api/me")
    assert.equal(res.statusCode, 401)
    assert.match(res.json().error.message, /sign in/i)
  })

  test("tokens signed by another key or issuer, without a user, or expired are refused", async () => {
    const { privateKey } = await generateKeyPair("RS256")
    const foreign = await new SignJWT({ token_use: "access", client_id: "test-client" })
      .setProtectedHeader({ alg: "RS256", kid: "test-key" })
      .setIssuer("https://cognito.test/pool")
      .setSubject(randomUUID())
      .setExpirationTime("5m")
      .sign(privateKey)
    for (const token of [
      foreign,
      await h.token(randomUUID(), [], { iss: "https://cognito.test/other-pool" }),
      await h.token(randomUUID(), [], { client_id: "another-app" }),
      await h.token(randomUUID(), [], { token_use: "id" }),
      await h.token("", []),
      await h.token(randomUUID(), [], { exp: Math.floor(Date.now() / 1000) - 60 }),
      "not-a-jwt",
      "fake-token:admin@lms.com:Admin",
      "dev-token:superadmin@lms.com:Super Admin",
      "dev-session:invented",
    ]) {
      const res = await get("/api/me", token)
      assert.equal(res.statusCode, 401, `token should be refused: ${token.slice(0, 20)}`)
    }
  })
})

describe("accounts", () => {
  test("the first request creates the account from the Cognito profile, later ones reuse it", async () => {
    const u = await h.user({ name: "Riya Sen" })
    const first = await u.call("GET", "/api/me")
    assert.equal(first.status, 200)
    assert.equal(first.body.email, u.email)
    assert.equal(first.body.full_name, "Riya Sen")
    assert.equal(first.body.role, "Student")
    const second = await u.call("GET", "/api/me")
    assert.equal(second.body.id, first.body.id)
    const rows = await h.ctx.db.select().from(users).where(eq(users.auth_subject, u.sub))
    assert.equal(rows.length, 1)
  })

  test("parallel first requests still create one account", async () => {
    const u = await h.user()
    const results = await Promise.all(Array.from({ length: 5 }, () => u.call("GET", "/api/me")))
    assert.ok(results.every((r) => r.status === 200), JSON.stringify(results.map((r) => r.body)))
    assert.equal(new Set(results.map((r) => r.body.id)).size, 1)
  })

  test("the role follows the Cognito group in the token", async () => {
    const u = await h.user({ groups: ["evaluators"] })
    assert.equal((await u.call("GET", "/api/me")).body.role, "Evaluator")
    const promoted = await h.token(u.sub, ["evaluators", "admins"])
    assert.equal((await get("/api/me", promoted)).json().role, "Admin")
  })

  test("a token without a role keeps the role the account has, so nobody is demoted by a missing claim", async () => {
    const u = await h.user({ groups: ["teachers"] })
    assert.equal((await u.call("GET", "/api/me")).body.role, "Teacher")
    const plain = await h.token(u.sub, [])
    assert.equal((await get("/api/me", plain)).json().role, "Teacher")
  })
})

describe("sign out of all devices", () => {
  test("refuses every access token issued before it, and accepts the next sign-in", async () => {
    const u = await h.user()
    const older = await h.token(u.sub, [], { iat: Math.floor(Date.now() / 1000) - 30 })
    assert.equal((await get("/api/me", older)).statusCode, 200)
    const out = await h.app.inject({ method: "POST", url: "/api/me/sign-out-everywhere", headers: { authorization: `Bearer ${older}` } })
    assert.equal(out.statusCode, 204)
    const refused = await get("/api/me", older)
    assert.equal(refused.statusCode, 401)
    assert.match(refused.json().error.message, /signed out/i)
    const fresh = await h.token(u.sub, [], { iat: Math.floor(Date.now() / 1000) + 1 })
    assert.equal((await get("/api/me", fresh)).statusCode, 200)
  })

  test("a demo email does not grant demo behavior with strict auth", async () => {
    const demo = await h.user({ email: h.ctx.config.DEMO_STUDENT_EMAIL, name: "Niharika", keep: true })
    const res = await demo.call("POST", "/api/me/sign-out-everywhere")
    assert.equal(res.status, 204)
  })
})

test("passwordless login is removed even in development with demo data enabled", async () => {
  const old = { NODE_ENV: h.ctx.config.NODE_ENV, DEMO_MODE: h.ctx.config.DEMO_MODE }
  Object.assign(h.ctx.config, { NODE_ENV: "development", DEMO_MODE: true })
  const app = await buildApp(h.ctx, { logger: false })
  try {
    const response = await app.inject({ method: "POST", url: "/api/auth/fake-login", headers: { host: "localhost:4000", origin: "http://localhost:8443" }, payload: { email: "admin@lms.com", role: "Admin" } })
    assert.equal(response.statusCode, 404)
    for (const token of ["fake-token:admin@lms.com:Admin", "dev-session:" + "a".repeat(64)]) {
      const profile = await app.inject({ method: "GET", url: "/api/me", headers: { authorization: `Bearer ${token}` } })
      assert.equal(profile.statusCode, 401)
    }
  } finally { Object.assign(h.ctx.config, old); await app.close() }
})

test("all six roles resolve from the verified Cognito group", async () => {
  for (const [group, role] of [["super-admins", "Super Admin"], ["admins", "Admin"], ["teachers", "Teacher"], ["evaluators", "Evaluator"], ["support", "Support"], ["students", "Student"]]) {
    const user = await h.user({ groups: [group] })
    const response = await user.call("GET", "/api/me")
    assert.equal(response.status, 200)
    assert.equal(response.body.role, role)
    assert.equal(response.body.is_demo, false)
  }
})

describe("accounts made by administrators", () => {
  test("usernames are the part before the first dot, then the whole name, then numbered", () => {
    assert.deepEqual(usernamesFor("Karthik.Bodapati@school.test").slice(0, 3), ["karthik", "karthik.bodapati", "karthik.bodapati2"])
    assert.deepEqual(usernamesFor("keerthi@school.test").slice(0, 2), ["keerthi", "keerthi2"])
    assert.equal(usernamesFor("a.b+tag@school.test")[0], "a.b", "one letter is too short")
  })

  test("a teacher and learners get a username and starting password; one email can hold one account per role", async () => {
    const admin = await h.user({ groups: ["admins"] }), id = randomUUID().slice(0, 8), email = `t${id}.first@test.quantumlms.dev`
    const teacher = await admin.call("POST", "/api/admin/teachers", { name: "Asha First", email })
    assert.equal(teacher.status, 200, JSON.stringify(teacher.body)); assert.equal(teacher.body.sign_in.username, `t${id}`); assert.ok(teacher.body.sign_in.password.length >= 6)
    assert.equal((await admin.call("POST", "/api/admin/teachers", { name: "Asha First", email })).status, 409)
    const learner = await admin.call("POST", "/api/admin/students/enrol", { name: "Asha First", email })
    assert.equal(learner.status, 200, JSON.stringify(learner.body)); assert.equal(learner.body.sign_in.username, `t${id}.first`)
    assert.equal((await admin.call("POST", "/api/admin/students/enrol", { name: "Asha First", email })).body.sign_in, null, "already has a sign-in")
    const rows = await h.ctx.db.select().from(users).where(eq(users.email, email))
    assert.deepEqual(rows.map((r) => r.role).sort(), ["Student", "Teacher"])
    const reset = await admin.call("POST", `/api/admin/accounts/${teacher.body.teacher.id}/reset-password`)
    assert.equal(reset.body.sign_in.username, `t${id}`)
  })

  test("a failed sign-in is finished by adding the same learner again", async () => {
    const admin = await h.user({ groups: ["admins"] }), real = h.ctx.auth.createUser, body = { name: "Retry Me", email: `r${randomUUID().slice(0, 8)}@test.quantumlms.dev` }
    h.ctx.auth.createUser = async () => { throw new Error("Cognito is down") }
    try { assert.equal((await admin.call("POST", "/api/admin/students/enrol", body)).status, 503) } finally { h.ctx.auth.createUser = real }
    assert.ok((await admin.call("POST", "/api/admin/students/enrol", body)).body.sign_in.username)
  })

  test("only a super admin resets an administrator's password, and learners can't reset anyone's", async () => {
    const admin = await h.user({ groups: ["admins"] }), other = await h.user({ groups: ["admins"] }), boss = await h.user({ groups: ["super-admins"] }), learner = await h.user()
    const url = `/api/admin/accounts/${(await other.call("GET", "/api/me")).body.id}/reset-password`
    assert.equal((await admin.call("POST", url)).status, 403)
    assert.equal((await learner.call("POST", url)).status, 403)
    assert.equal((await boss.call("POST", url)).status, 200)
  })

  test("signing up with an email that already has a sign-in doesn't take over that account", async () => {
    const owner = await h.user(); await owner.call("GET", "/api/me")
    const intruder = await h.user({ email: owner.email })
    assert.equal((await intruder.call("GET", "/api/me")).status, 403)
  })
})
