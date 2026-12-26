// Creates many accounts at once, each with its sign-in and the INITIAL_PASSWORD people must replace. Reads lines from stdin:
//   role,username,email,full name[,current email]
// An empty username means the part of the email before the first dot. With "current email", the existing account of that role and
// email is given the new email and sign-in, so its batches and classes are kept. Safe to run again: finished lines are skipped.
//   docker compose exec -T api node dist/auth/create-accounts.js < accounts.csv
import { and, eq, isNull, sql } from "drizzle-orm"
import { createContext } from "../bootstrap.js"
import { loadConfig } from "../config.js"
import { ROLES, users, type Role } from "../db/schema.js"
import { createAccount, USERNAME } from "./accounts.js"

const config = loadConfig()
if (!config.INITIAL_PASSWORD) throw new Error("Set INITIAL_PASSWORD first, or nobody would know their starting password")
const ctx = createContext({ ...config, DATABASE_POOL_MAX: 1 })
let input = ""
for await (const chunk of process.stdin) input += chunk
let failed = 0
for (const line of input.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"))) {
  const [role, username, email, name, current] = line.split(",").map((v) => v.trim())
  try {
    if (!ROLES.includes(role as Role) || !email?.includes("@") || !name || (username && !USERNAME.test(username))) throw new Error("expected role,username,email,full name")
    if (current) await ctx.db.update(users).set({ email: email.toLowerCase() }).where(and(sql`lower(${users.email}) = ${current.toLowerCase()}`, eq(users.role, role), isNull(users.username)))
    const { user } = await createAccount(ctx, { role: role as Role, email, name, username: username || undefined })
    console.log(`${user.username}\t${role}\t${email}`)
  } catch (e) {
    if ((e as { status?: number }).status === 409) console.log(`skipped\t${role}\t${email}\t${(e as Error).message}`)
    else { failed++; console.error(`FAILED\t${role}\t${email}\t${(e as Error).message}`) }
  }
}
await ctx.pool.end()
process.exit(failed ? 1 : 0)
