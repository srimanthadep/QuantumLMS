import { jwtVerify, type JWTVerifyGetKey } from "jose"
import type { Role } from "../db/schema.js"
import { unauthorized } from "../errors.js"

/** What the API needs from a verified Cognito access token. */
export interface TokenClaims {
  /** The Cognito user id. */
  sub: string
  username: string
  /** The role of the user's Cognito group. Absent (no group) means "keep the role the API already knows". */
  role?: Role
  /** When Cognito issued the token, in seconds. Compared with the account's sessions_revoked_at. */
  issuedAt: number
  token: string
}

export type VerifyToken = (token: string) => Promise<TokenClaims>

/** Cognito group -> app role, highest privilege first. */
export const GROUP_ROLES: [string, Role][] = [
  ["super-admins", "Super Admin"],
  ["admins", "Admin"],
  ["support", "Support"],
  ["evaluators", "Evaluator"],
  ["teachers", "Teacher"],
  ["students", "Student"],
]
export const ROLE_GROUP = Object.fromEntries(GROUP_ROLES.map(([group, role]) => [role, group])) as Record<Role, string>

const expired = () => unauthorized("Your session expired. Sign in again.")

/** Verifies Cognito access tokens: signature, issuer (our user pool), expiry, and that our own web app asked for them. */
export function createTokenVerifier(opts: { issuer: string; clientId: string; keys: JWTVerifyGetKey }): VerifyToken {
  // Short-lived cache so a burst of requests with one token verifies it once.
  const cache = new Map<string, { claims: TokenClaims; expiresAt: number }>()
  return async (token) => {
    const now = Date.now()
    const hit = cache.get(token)
    if (hit && now < hit.expiresAt) return hit.claims
    cache.delete(token)
    let payload
    try {
      ;({ payload } = await jwtVerify(token, opts.keys, { issuer: opts.issuer, clockTolerance: 5, requiredClaims: ["exp"] }))
    } catch {
      throw expired()
    }
    if (payload.token_use !== "access" || payload.client_id !== opts.clientId || !payload.sub) throw expired()
    const groups = Array.isArray(payload["cognito:groups"]) ? payload["cognito:groups"] : []
    const role = GROUP_ROLES.find(([group]) => groups.includes(group))?.[1]
    const claims: TokenClaims = { sub: payload.sub, username: String(payload.username ?? payload.sub), ...(role ? { role } : {}), issuedAt: payload.iat ?? 0, token }
    const expiresAt = Math.min(now + 60_000, payload.exp! * 1000 - 5_000)
    if (expiresAt > now) {
      if (cache.size >= 500) cache.delete(cache.keys().next().value!)
      cache.set(token, { claims, expiresAt })
    }
    return claims
  }
}
