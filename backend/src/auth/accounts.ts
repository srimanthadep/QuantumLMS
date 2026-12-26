import { randomBytes } from "node:crypto"
import { and, eq, isNull, ne, sql } from "drizzle-orm"
import type { AppContext } from "../context.js"
import { users, type Role } from "../db/schema.js"
import { AppError, conflict } from "../errors.js"
import { emailPage, sendEmails } from "../lib/email.js"
import { invalidateUserCache } from "./users.js"

export const USERNAME = /^[a-z0-9][a-z0-9._-]{1,63}$/
/** What the person needs for their first sign-in. Shown once to the administrator who created the account. */
export interface SignInDetails { username: string; password: string }

/** Everyone gets the school's starting password, or a random one when none is set; Cognito makes them replace it. */
const startingPassword = (ctx: AppContext) => ctx.config.INITIAL_PASSWORD ?? randomBytes(9).toString("base64url")

/** The part before the first dot (srimanth.adep@… is "srimanth"), then the whole name, then numbered. */
export function usernamesFor(email: string): string[] {
  const local = email.split("@")[0].toLowerCase().split("+")[0].replace(/[^a-z0-9._-]/g, "").replace(/^[._-]+|[._-]+$/g, "")
  const full = USERNAME.test(local) ? local : `user${local}`
  const first = full.split(".")[0]
  return [...new Set([USERNAME.test(first) ? first : full, full, ...Array.from({ length: 50 }, (_, i) => `${full}${i + 2}`)])]
}

/** Gives a database account its Cognito sign-in. Safe to call again after a failure. */
export async function createSignIn(ctx: AppContext, user: typeof users.$inferSelect, username?: string): Promise<SignInDetails> {
  const password = startingPassword(ctx)
  for (const candidate of username ? [username] : usernamesFor(user.email)) {
    const [taken] = await ctx.db.select({ id: users.id }).from(users).where(and(eq(users.username, candidate), ne(users.id, user.id)))
    try {
      if (taken) throw conflict(`The username "${candidate}" is taken`)
      const { sub } = await ctx.auth.createUser({ username: candidate, email: user.email, name: user.full_name, role: user.role as Role, password })
      await ctx.db.update(users).set({ auth_subject: sub, username: candidate, provisioning_state: "active", updated_at: new Date() }).where(eq(users.id, user.id))
      invalidateUserCache(user.id)
      return { username: candidate, password }
    } catch (e) {
      if (e instanceof AppError && e.status === 409) { if (username) throw e; continue }
      console.error("Cognito account creation failed", e)
      throw new AppError(503, "provisioning_failed", "The person was saved but their sign-in could not be created. Try again with the same email.")
    }
  }
  throw conflict("Choose a username for this person")
}

/** Creates an account with its sign-in, or adds the sign-in to one that has none yet. One email can hold one account per role. */
export async function createAccount(ctx: AppContext, input: { name: string; email: string; role: Role; username?: string }) {
  const email = input.email.trim().toLowerCase()
  const sameAccount = and(sql`lower(${users.email}) = ${email}`, eq(users.role, input.role))
  const [created] = await ctx.db.insert(users).values({ email, full_name: input.name, role: input.role, provisioning_state: "pending" }).onConflictDoNothing().returning()
  const user = created ?? (await ctx.db.update(users).set({ full_name: input.name, disabled_at: null }).where(and(sameAccount, isNull(users.auth_subject))).returning())[0]
  if (!user) throw conflict(`${email} already has ${/^[AE]/.test(input.role) ? "an" : "a"} ${input.role.toLowerCase()} account`)
  const signIn = await createSignIn(ctx, user, input.username)
  const [ready] = await ctx.db.select().from(users).where(eq(users.id, user.id))
  return { user: ready, signIn }
}

/** For a learner who may already have an account: null when they can sign in already, otherwise their new details (also emailed). */
export async function ensureSignIn(ctx: AppContext, id: string): Promise<SignInDetails | null> {
  const [user] = await ctx.db.select().from(users).where(eq(users.id, id))
  if (!user || user.auth_subject) return null
  const signIn = await createSignIn(ctx, user)
  await emailSignIn(ctx, user, signIn)
  return signIn
}

/** Puts the starting password back, for someone who forgot theirs or never used it in time. */
export async function resetPassword(ctx: AppContext, user: typeof users.$inferSelect): Promise<SignInDetails> {
  if (!user.auth_subject || !user.username) return createSignIn(ctx, user)
  const password = startingPassword(ctx)
  await ctx.auth.setPassword(user.username, password, false)
  await ctx.db.update(users).set({ sessions_revoked_at: new Date() }).where(eq(users.id, user.id))
  await ctx.auth.signOutEverywhere(user.username)
  invalidateUserCache(user.id)
  return { username: user.username, password }
}

/** Tells a new person how to sign in. The account works without the email and the administrator sees the details, so a failure is only logged. */
export async function emailSignIn(ctx: AppContext, user: { email: string; full_name: string }, signIn: SignInDetails) {
  if (!ctx.config.RESEND_API_KEY) return
  const site = ctx.config.corsOrigins[0]
  await sendEmails(ctx, [{ from: ctx.config.EMAIL_FROM, to: [user.email], subject: "Your Quantum School of AI account", ...emailPage({
    site, title: "Your account is ready", name: user.full_name, intro: "Sign in with these details. You'll choose your own password the first time.",
    rows: [["Username", signIn.username], ["Starting password", signIn.password]], action: "Sign in", link: `${site}/auth`, note: "Don't share these details with anyone.",
  }) }]).catch((err) => console.error("sign-in email failed", err))
}
