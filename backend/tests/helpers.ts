import { randomUUID } from "node:crypto"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { and, inArray, like, lt, sql } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWK } from "jose"
import type { FastifyInstance, InjectOptions } from "fastify"
import { buildApp } from "../src/app.js"
import type { AuthGateway, AuthProfile } from "../src/auth/clerk.js"
import { createJwtVerifier } from "../src/auth/tokens.js"
import type { Role } from "../src/db/schema.js"
import { createContext } from "../src/bootstrap.js"
import { loadConfig } from "../src/config.js"
import type { AppContext } from "../src/context.js"
import { users } from "../src/db/schema.js"
import { modules } from "../src/modules.js"
import type { Gemini } from "../src/ai/gemini.js"
import { assertTestDatabase, testDatabaseUrl } from "./isolation.js"

export const TEST_DOMAIN = "test.quantumlms.dev"
const ISSUER = "https://clerk.test"

/** Tests still name roles by group (["admins"]); the token carries the Clerk public-metadata role it maps to. */
const GROUP_ROLES: [string, Role][] = [
  ["super-admins", "Super Admin"],
  ["admins", "Admin"],
  ["support", "Support"],
  ["evaluators", "Evaluator"],
  ["teachers", "Teacher"],
  ["students", "Student"],
]
export const roleFor = (groups: string[]): Role | undefined => GROUP_ROLES.find(([g]) => groups.includes(g))?.[1]

export interface TestHarness {
  app: FastifyInstance
  ctx: AppContext
  /** Signs a Clerk-style session token. `overrides` lets tests forge bad ones. */
  token(sub: string, groups?: string[], overrides?: Record<string, unknown>): Promise<string>
  /** A new Clerk user known to the fake gateway. `keep` leaves the account in place after the run (the demo student). */
  user(opts?: { name?: string; groups?: string[]; email?: string; keep?: boolean }): Promise<TestUser>
  close(): Promise<void>
}

export interface TestUser {
  sub: string
  email: string
  token: string
  groups: string[]
  call(method: InjectOptions["method"], url: string, payload?: unknown): Promise<{ status: number; body: any }>
}

/** An app wired to the real database, with a local token issuer, a fake Clerk and a temporary upload folder. */
export async function createHarness(opts: { ai?: Gemini } = {}): Promise<TestHarness> {
  const databaseUrl = testDatabaseUrl()
  const { privateKey, publicKey } = await generateKeyPair("RS256")
  const jwk: JWK = { ...(await exportJWK(publicKey)), kid: "test-key", alg: "RS256", use: "sig" }
  const keys = createLocalJWKSet({ keys: [jwk] })
  const uploads = mkdtempSync(path.join(tmpdir(), "qlms-test-uploads-"))

  const profiles = new Map<string, AuthProfile>()
  const auth: AuthGateway = {
    async getProfile(userId) {
      const p = profiles.get(userId)
      if (!p) throw Object.assign(new Error("User not found"), { status: 404 })
      return p
    },
    async invite() { return { userId: `user_${randomUUID()}` } },
    async setRole() {},
    async setEnabled() {},
    async signOutEverywhere() {},
    async setPassword() {},
    async disableMfa() {},
  }

  const config = loadConfig({
    ...process.env,
    NODE_ENV: "test",
    DATABASE_URL: databaseUrl,
    DATABASE_SSL: "disable",
    DATABASE_CA_CERT: undefined,
    DEMO_MODE: "false",
    LOG_LEVEL: "silent",
    CLERK_SECRET_KEY: undefined,
    STORAGE_DRIVER: "local",
    LOCAL_STORAGE_DIR: uploads,
    UPLOAD_SIGNING_SECRET: "test-upload-signing-secret",
    REPLAY_ENABLED: "true", ZOOM_RECORDING_WEBHOOK_ENABLED: "false", ZOOM_RECORDING_WEBHOOK_SECRET: undefined,
    NOTIFICATION_SWEEP_SECONDS: "0", REALTIME_POLL_MS: "0",
    COMPLETION_SWEEP_SECONDS: "0",
    QUIZ_SWEEP_SECONDS: "0",
    SCHEDULE_SWEEP_SECONDS: "0",
    PAYMENT_SWEEP_SECONDS: "0",
    CLEANUP_SWEEP_SECONDS: "0",
    RAZORPAY_KEY_ID: undefined, RAZORPAY_KEY_SECRET: undefined, RAZORPAY_WEBHOOK_SECRET: undefined,
    // Tests never call the real AI service; a test that needs answers passes a fake.
    GEMINI_API_KEY: undefined,
    // Two test files run at once next to the dev server; Supabase's session pooler allows 15 clients in total.
    DATABASE_POOL_MAX: "4",
  })
  const verifyToken = createJwtVerifier({ issuer: ISSUER, keys })
  const ctx = createContext(config, { auth, verifyToken })
  if (opts.ai) ctx.ai = opts.ai
  await assertTestDatabase(ctx.pool)
  const app = await buildApp(ctx, { logger: false, modules })
  const created: string[] = []
  // Test files run in parallel, each with its own harness: a run tag keeps one file's cleanup off another's users.
  const tag = randomUUID().slice(0, 6)

  const token: TestHarness["token"] = (sub, groups = [], { exp, iat, ...overrides } = {}) =>
    new SignJWT({ azp: "http://localhost:8443", sid: `sess_${randomUUID()}`, ...(roleFor(groups) ? { role: roleFor(groups) } : {}), ...overrides })
      .setProtectedHeader({ alg: "RS256", kid: "test-key" })
      .setIssuer(ISSUER)
      .setSubject(sub)
      .setIssuedAt(typeof iat === "number" ? iat : undefined)
      .setExpirationTime(typeof exp === "number" ? exp : "15m")
      .sign(privateKey)

  return {
    app,
    ctx,
    token,
    async user(opts = {}) {
      const sub = randomUUID()
      const email = opts.email ?? `t-${tag}-${sub.slice(0, 8)}@${TEST_DOMAIN}`
      profiles.set(sub, { email, emailVerified: true, name: opts.name ?? "Test Learner" })
      if (!opts.keep) created.push(email)
      const groups = opts.groups ?? []
      const tok = await token(sub, groups)
      return {
        sub,
        email,
        token: tok,
        groups,
        async call(method, url, payload) {
          const res = await app.inject({
            method,
            url,
            headers: { authorization: `Bearer ${tok}`, ...(payload !== undefined ? { "content-type": "application/json" } : {}) },
            payload: payload === undefined ? undefined : JSON.stringify(payload),
          })
          let body: unknown = null
          try {
            body = res.body ? JSON.parse(res.body) : null
          } catch {
            body = res.body
          }
          return { status: res.statusCode, body }
        },
      }
    },
    async close() {
      try {
      if(created.length){
        const emails=sql.join(created.map(email=>sql`${email}`),sql`, `)
        await ctx.db.execute(sql`delete from lms.completion_events where completion_id in(select id from lms.completions where student_id in(select id from lms.users where email in(${emails})))`)
        await ctx.db.execute(sql`delete from lms.completion_credentials where student_id in(select id from lms.users where email in(${emails}))`)
        await ctx.db.execute(sql`delete from lms.completions where student_id in(select id from lms.users where email in(${emails}))`)
      }
      if (created.length) await ctx.db.delete(users).where(inArray(users.email, created))
      await ctx.db.delete(users).where(like(users.email, `t-${tag}-%@${TEST_DOMAIN}`))
      // Leftovers from runs that crashed before cleaning up.
      await ctx.db.delete(users).where(and(like(users.email, `%@${TEST_DOMAIN}`), lt(users.created_at, new Date(Date.now() - 2 * 3600_000))))
      } finally {
      await app.close()
      await ctx.pool.end()
      rmSync(uploads, { recursive: true, force: true })
      }
    },
  }
}
