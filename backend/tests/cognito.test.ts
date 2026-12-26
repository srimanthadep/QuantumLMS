// The real pieces together: the Cognito emulator, the API's gateway and token check, and the browser's own sign-in code.
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { createServer, type AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import path from "node:path"
import { after, before, test } from "node:test"
import { fileURLToPath } from "node:url"
import { build } from "esbuild"
import type { FastifyInstance } from "fastify"
import { setupLocalPool } from "../scripts/setup-cognito-local.js"
import { buildApp } from "../src/app.js"
import { createAccount, resetPassword } from "../src/auth/accounts.js"
import { createContext } from "../src/bootstrap.js"
import { loadConfig } from "../src/config.js"
import type { AppContext } from "../src/context.js"
import { modules } from "../src/modules.js"
import { testDatabaseUrl } from "./isolation.js"

const START = "start-1"
const g = globalThis as Record<string, unknown>
let emulator: ReturnType<typeof spawn>, dir: string, ctx: AppContext, app: FastifyInstance
/** frontend/src/lib/auth.ts, bundled below; untyped because the API has no DOM types. */
let web: any

const freePort = () => new Promise<number>((resolve) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address() as AddressInfo; s.close(() => resolve(port)) }) })
const me = async () => { const r = await app.inject({ url: "/api/me", headers: { authorization: `Bearer ${await web.accessToken()}` } }); return { status: r.statusCode, body: r.json() } }

before(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "qlms-cognito-"))
  const port = await freePort(), endpoint = `http://127.0.0.1:${port}`
  emulator = spawn(process.execPath, [fileURLToPath(new URL("../node_modules/cognito-local/lib/bin/start.js", import.meta.url))], { cwd: dir, env: { ...process.env, HOST: "127.0.0.1", PORT: String(port) }, stdio: "ignore", windowsHide: true })
  for (let i = 0; i < 150 && !(await fetch(endpoint).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 100))
  const { poolId, clientId } = await setupLocalPool(endpoint, "ap-south-1")
  ctx = createContext(loadConfig({ ...process.env, NODE_ENV: "test", DATABASE_URL: testDatabaseUrl(), DATABASE_SSL: "disable", LOG_LEVEL: "silent", STORAGE_DRIVER: "local", LOCAL_STORAGE_DIR: dir, UPLOAD_SIGNING_SECRET: "test-upload-signing-secret",
    COGNITO_REGION: "ap-south-1", COGNITO_USER_POOL_ID: poolId, COGNITO_CLIENT_ID: clientId, COGNITO_ENDPOINT: endpoint, INITIAL_PASSWORD: START, RESEND_API_KEY: undefined, GEMINI_API_KEY: undefined,
    NOTIFICATION_SWEEP_SECONDS: "0", REALTIME_POLL_MS: "0", COMPLETION_SWEEP_SECONDS: "0", QUIZ_SWEEP_SECONDS: "0", SCHEDULE_SWEEP_SECONDS: "0", PAYMENT_SWEEP_SECONDS: "0", CLEANUP_SWEEP_SECONDS: "0" }))
  app = await buildApp(ctx, { logger: false, modules })
  const store = new Map<string, string>()
  g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) }
  const bundle = await build({ entryPoints: [fileURLToPath(new URL("../../frontend/src/lib/auth.ts", import.meta.url))], bundle: true, write: false, format: "esm", platform: "browser",
    define: { "import.meta.env": JSON.stringify({ VITE_COGNITO_CLIENT_ID: clientId, VITE_COGNITO_ENDPOINT: endpoint }), "process.env.NODE_ENV": '"production"' } })
  web = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`)
})
after(async () => {
  delete g.localStorage
  await app?.close()
  await ctx?.pool.end().catch(() => undefined)
  if (emulator?.exitCode === null) await new Promise((r) => { emulator.once("exit", r); emulator.kill() })
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
})

test("an account made by the school signs in, must replace the starting password, and reaches the API with its role", async () => {
  const { user, signIn } = await createAccount(ctx, { name: "Meera Teacher", email: "meera.k@school.test", role: "Teacher" })
  assert.deepEqual(signIn, { username: "meera.k", password: START })

  const challenge = await web.signIn(" Meera.K ", START)
  assert.ok(challenge, "the starting password alone must not sign anyone in")
  assert.equal(await web.accessToken(), null)

  await web.chooseNewPassword(challenge, "a-better-password")
  const first = await me()
  assert.equal(first.status, 200)
  assert.equal(first.body.id, user.id)
  assert.equal(first.body.role, "Teacher")

  await assert.rejects(web.changePassword("not-my-password", "another-password"))
  await web.changePassword("a-better-password", "another-password")
  await web.signOutHere()
  assert.equal(await web.accessToken(), null)
  await assert.rejects(web.signIn("meera.k", "a-better-password"))
  assert.equal(await web.signIn("meera.k", "another-password"), null)

  // A token about to expire is renewed without signing in again.
  const saved = JSON.parse((g.localStorage as Storage).getItem("lms_auth")!)
  ;(g.localStorage as Storage).setItem("lms_auth", JSON.stringify({ ...saved, expiresAt: Date.now() + 1000 }))
  assert.equal((await me()).status, 200)

  // An administrator's reset brings the starting password back, and it has to be replaced again.
  await resetPassword(ctx, { ...user, username: "meera.k" })
  // shortcut: the emulator doesn't compare starting passwords (Cognito does), so a wrong one can't be tested here.
  assert.ok(await web.signIn("meera.k", START))
})

test("the same email can hold one account per role, and equal names get different usernames", async () => {
  const make = (email: string, role: "Student" | "Teacher") => createAccount(ctx, { name: "Karthik Test", email, role }).then((r) => r.signIn.username)
  assert.equal(await make("karthik.a@school.test", "Student"), "karthik.a")
  assert.equal(await make("karthik.b@school.test", "Student"), "karthik.b")
  assert.equal(await make("karthik.a@school.test", "Teacher"), "karthik.a2")
  await assert.rejects(make("karthik.a@school.test", "Student"), /already has a student account/)
})
