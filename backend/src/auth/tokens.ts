import { verifyToken as verifyClerkToken } from "@clerk/backend"
import { jwtVerify, type JWTPayload, type JWTVerifyGetKey } from "jose"
import { ROLES, type Role } from "../db/schema.js"
import { unauthorized } from "../errors.js"

/** What the API needs from a verified Clerk session token. */
export interface TokenClaims {
  /** The Clerk user id (user_…). */
  sub: string
  username: string
  /**
   * The role from the user's Clerk public metadata, when the session token carries it (session token claim
   * `"role": "{{user.public_metadata.role}}"`). Absent means "keep the role the API already knows".
   */
  role?: Role
  /** When Clerk issued the token, in seconds. Compared with the account's sessions_revoked_at. */
  issuedAt: number
  token: string
}

export type VerifyToken = (token: string) => Promise<TokenClaims>

export const isRole = (r: unknown): r is Role => typeof r === "string" && (ROLES as readonly string[]).includes(r)

const expired = () => unauthorized("Your session expired. Sign in again.")

function claimsFrom(payload: JWTPayload & Record<string, unknown>, token: string): TokenClaims {
  if (typeof payload.sub !== "string" || !payload.sub) throw expired()
  const metadataRole = (payload.metadata as { role?: unknown } | undefined)?.role
  const role = isRole(payload.role) ? payload.role : isRole(metadataRole) ? metadataRole : undefined
  return { sub: payload.sub, username: payload.sub, ...(role ? { role } : {}), issuedAt: typeof payload.iat === "number" ? payload.iat : 0, token }
}

/** Short-lived cache so a burst of requests with one token verifies it once. */
function cached(verify: (token: string) => Promise<{ claims: TokenClaims; exp?: number }>): VerifyToken {
  const cache = new Map<string, { claims: TokenClaims; expiresAt: number }>()
  return async (token) => {
    const now = Date.now()
    const hit = cache.get(token)
    if (hit && now < hit.expiresAt) return hit.claims
    let result
    try {
      result = await verify(token)
    } catch {
      cache.delete(token)
      throw expired()
    }
    const expiresAt = Math.min(now + 60_000, result.exp ? result.exp * 1000 - 5_000 : now + 60_000)
    if (expiresAt > now) {
      if (cache.size >= 500) cache.delete(cache.keys().next().value!)
      cache.set(token, { claims: result.claims, expiresAt })
    }
    return result.claims
  }
}

/**
 * Verifies Clerk session tokens: signature (Clerk's JWKS, fetched with the secret key, or the PEM key for a networkless
 * check), expiry, and that the token was minted for one of our own sites (authorized parties).
 */
export function createClerkVerifier(opts: { secretKey?: string; jwtKey?: string; authorizedParties: string[] }): VerifyToken {
  return cached(async (token) => {
    const payload = (await verifyClerkToken(token, { secretKey: opts.secretKey, jwtKey: opts.jwtKey, authorizedParties: opts.authorizedParties, clockSkewInMs: 5_000 })) as JWTPayload & Record<string, unknown>
    return { claims: claimsFrom(payload, token), exp: payload.exp }
  })
}

/** A verifier for tokens signed with a local key (tests). Reads the same claims as Clerk tokens. */
export function createJwtVerifier(opts: { keys: JWTVerifyGetKey; issuer: string }): VerifyToken {
  return cached(async (token) => {
    const { payload } = await jwtVerify(token, opts.keys, { issuer: opts.issuer, clockTolerance: 5 })
    return { claims: claimsFrom(payload as JWTPayload & Record<string, unknown>, token), exp: payload.exp }
  })
}
