import { and, eq, isNull, sql } from "drizzle-orm"
import type { Db } from "../db/client.js"
import { users, type Role } from "../db/schema.js"
import { forbidden, unauthorized } from "../errors.js"
import type { AuthGateway } from "./cognito.js"
import type { TokenClaims } from "./tokens.js"

export interface AuthUser {
  id: string
  sub: string
  username: string
  email: string
  full_name: string
  avatar_url: string | null
  role: Role
  is_demo: boolean
  token: string
}

/** Runs once for a new account, inside the transaction that creates it (student profile, evaluator profile …). */
export type Onboard = (tx: Parameters<Parameters<Db["transaction"]>[0]>[0], user: AuthUser) => Promise<void>

const SEEN_EVERY_MS = 5 * 60_000
const USER_CACHE_TTL_MS = 60_000

const userRowCache = new Map<string, { row: typeof users.$inferSelect; expiresAt: number }>()

export function invalidateUserCache(idOrSub?: string) {
  if (!idOrSub) {
    userRowCache.clear()
    return
  }
  userRowCache.delete(idOrSub)
  for (const [sub, entry] of userRowCache.entries()) {
    if (entry.row.id === idOrSub || entry.row.email.toLowerCase() === idOrSub.toLowerCase()) {
      userRowCache.delete(sub)
    }
  }
}

function cacheUserRow(sub: string, row: typeof users.$inferSelect) {
  if (userRowCache.size >= 1000) {
    const oldest = userRowCache.keys().next().value
    if (oldest) userRowCache.delete(oldest)
  }
  userRowCache.set(sub, { row, expiresAt: Date.now() + USER_CACHE_TTL_MS })
}

function nameFromEmail(email: string): string {
  const local = email.split("@")[0] ?? ""
  const words = local.replace(/[._-]+/g, " ").trim()
  return words ? words.replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 120) : "Learner"
}

/**
 * The account behind a verified Cognito token. Accounts made by administrators are found by their Cognito id. Someone who signed
 * up on their own gets a row on first sight, or the existing learner row with their verified email if it has no sign-in yet.
 * The role is the one of the user's Cognito group (set only through the API); without one, the role the database already has
 * is kept, and a brand-new account is a Student.
 */
export async function resolveUser(
  db: Db,
  auth: AuthGateway,
  claims: TokenClaims,
  opts: { demoEmails: string[]; onboard: Partial<Record<Role, Onboard>> },
): Promise<AuthUser> {
  const toAuth = (u: typeof users.$inferSelect): AuthUser => ({
    id: u.id,
    sub: claims.sub,
    username: claims.username,
    email: u.email,
    full_name: u.full_name,
    avatar_url: u.avatar_url,
    role: u.role as Role,
    is_demo: u.is_demo,
    token: claims.token,
  })

  const now = Date.now()
  const cachedEntry = userRowCache.get(claims.sub)
  const existing = (await db.select().from(users).where(eq(users.auth_subject, claims.sub)).limit(1))[0]

  if (existing) {
    if (existing.disabled_at || existing.provisioning_state !== "active") throw forbidden("This account is disabled or provisioning is incomplete.")
    // "Sign out of all devices" also ends access tokens issued before it, which Cognito keeps valid until they expire.
    if (existing.sessions_revoked_at && claims.issuedAt <= Math.floor(existing.sessions_revoked_at.getTime() / 1000)) {
      throw unauthorized("You were signed out. Sign in again.")
    }
    const isDemo = opts.demoEmails.includes(existing.email.toLowerCase())
    const role = claims.role ?? (existing.role as Role)
    const stale = !existing.last_seen_at || now - existing.last_seen_at.getTime() > SEEN_EVERY_MS
    if (existing.role !== role || existing.is_demo !== isDemo || stale) {
      const [u] = await db
        .update(users)
        .set({ role, is_demo: isDemo, last_seen_at: new Date(), updated_at: existing.role !== role ? new Date() : existing.updated_at })
        .where(eq(users.id, existing.id))
        .returning()
      cacheUserRow(claims.sub, u)
      return toAuth(u)
    }
    if (!cachedEntry || now >= cachedEntry.expiresAt) {
      cacheUserRow(claims.sub, existing)
    }
    return toAuth(existing)
  }

  const attrs = await auth.getProfile(claims)
  const email = attrs.email.trim().toLowerCase()
  if (!email) throw forbidden("Your account has no email address. Contact support.")
  // Linking to an existing row by email is only safe for an address the person proved they own.
  if (!attrs.emailVerified) throw forbidden("Verify your email address to continue.")
  const isDemo = opts.demoEmails.includes(email)

  return db.transaction(async (tx) => {
    const role: Role = claims.role ?? "Student"
    const [byEmail] = await tx.select().from(users).where(and(sql`lower(${users.email}) = ${email}`, eq(users.role, role))).limit(1)
    if (byEmail && byEmail.auth_subject !== claims.sub) {
      if (byEmail.disabled_at) throw forbidden("This account is disabled or provisioning is incomplete.")
      if (byEmail.auth_subject && !isDemo) throw forbidden("This email already has an account. Sign in with that account's username.")
      const [u] = await tx.update(users).set({ auth_subject: claims.sub, username: claims.username, provisioning_state: "active", last_seen_at: new Date(), updated_at: new Date() })
        .where(and(eq(users.id, byEmail.id), isDemo ? undefined : isNull(users.auth_subject))).returning()
      if (!u) throw forbidden("This email already has an account. Sign in with that account's username.")
      cacheUserRow(claims.sub, u)
      return toAuth(u)
    }
    const [u] = await tx
      .insert(users)
      .values({ auth_subject: claims.sub, username: claims.username, email, full_name: (attrs.name ?? "").trim().slice(0, 120) || nameFromEmail(email), role, is_demo: isDemo, last_seen_at: new Date() })
      .onConflictDoNothing({ target: users.auth_subject })
      .returning()
    if (!u) {
      // Another request created the row first.
      const [again] = await tx.select().from(users).where(eq(users.auth_subject, claims.sub)).limit(1)
      cacheUserRow(claims.sub, again)
      return toAuth(again)
    }
    cacheUserRow(claims.sub, u)
    const auth = toAuth(u)
    await opts.onboard[role]?.(tx, auth)
    return auth
  })
}
