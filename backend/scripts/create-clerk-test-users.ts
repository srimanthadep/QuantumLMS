// Creates one Clerk test user per role in the Clerk *development* instance and links each to the matching
// "Local Test …" account, so their batches, courses and classes carry over.
//   npx tsx --env-file=.env scripts/create-clerk-test-users.ts
// Emails use Clerk's test form (`+clerk_test`), so the verification code is always 424242 and no email is sent.
// The logins are written to backend/.data/clerk-test-users.json (git-ignored), never printed. Safe to run again:
// existing users keep their account and get a fresh password.
import { randomBytes } from "node:crypto"
import { mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import { createClerkClient } from "@clerk/backend"
import { sql } from "drizzle-orm"
import { loadConfig } from "../src/config.js"
import { createDb, createPool } from "../src/db/client.js"
import type { Role } from "../src/db/schema.js"

const secretKey = process.env.CLERK_SECRET_KEY
if (!secretKey?.startsWith("sk_test_")) {
  console.error("Set CLERK_SECRET_KEY to a development key (sk_test_…) in backend/.env. This script never touches production.")
  process.exit(1)
}
const ACCOUNTS: { role: Role; local: string; name: string }[] = [
  { role: "Student", local: "student.test", name: "Local Test Student" },
  { role: "Teacher", local: "teacher.test", name: "Local Test Teacher" },
  { role: "Evaluator", local: "evaluator.test", name: "Local Test Evaluator" },
  { role: "Support", local: "support.test", name: "Local Test Support" },
  { role: "Admin", local: "admin.test", name: "Local Test Admin" },
  { role: "Super Admin", local: "superadmin.test", name: "Local Test Super Admin" },
]
// 16 letters and digits: meets Clerk's 15-character minimum and its breached-password check.
const password = () => randomBytes(24).toString("base64").replace(/[^A-Za-z0-9]/g, "").slice(0, 16)

const clerk = createClerkClient({ secretKey })
const pool = createPool({ ...loadConfig(), DATABASE_POOL_MAX: 1 })
const db = createDb(pool)
const out: { role: Role; email: string; password: string }[] = []

for (const a of ACCOUNTS) {
  const email = `${a.local}+clerk_test@lms.com`
  const pass = password()
  const [first, ...rest] = a.name.split(" ")
  // The school's existing row moves to the test email, so the first Clerk sign-in links to it.
  await db.execute(sql`update lms.users set email = ${email}, updated_at = now() where lower(email) in (${`${a.local}@lms.com`}, ${email}) and auth_subject is null`)
  const existing = (await clerk.users.getUserList({ emailAddress: [email], limit: 1 })).data[0]
  if (existing) {
    await clerk.users.updateUser(existing.id, { password: pass, skipPasswordChecks: true })
    await clerk.users.updateUserMetadata(existing.id, { publicMetadata: { role: a.role } })
  } else {
    await clerk.users.createUser({ emailAddress: [email], username: a.local.replace(".", "_"), password: pass, firstName: first, lastName: rest.join(" "), publicMetadata: { role: a.role }, skipPasswordChecks: true })
  }
  out.push({ role: a.role, email, password: pass })
  console.log(`${existing ? "updated" : "created"} ${a.role}: ${email}`)
}
await pool.end()

const file = path.resolve(".data/clerk-test-users.json")
mkdirSync(path.dirname(file), { recursive: true })
writeFileSync(file, JSON.stringify({ note: "Clerk development test users. Verification code: 424242. Do not commit.", users: out }, null, 2))
console.log(`Logins saved to ${file}`)
