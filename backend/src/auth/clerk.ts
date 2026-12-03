import { createClerkClient } from "@clerk/backend"
import type { Role } from "../db/schema.js"
import { badRequest } from "../errors.js"
import { isRole } from "./tokens.js"

export interface AuthProfile {
  email: string
  emailVerified: boolean
  name?: string
  picture?: string
  role?: Role
}

/** The Clerk calls the API makes. An interface so tests run without a Clerk instance. */
export interface AuthGateway {
  /** The user's verified email, name, photo and role, read the first time the API sees them. */
  getProfile(userId: string): Promise<AuthProfile>
  /**
   * Invites someone with a role. Returns their Clerk user id when they already have an account (the role is applied to it),
   * or null while the invitation is pending; the account is linked by email on their first sign-in.
   */
  invite(email: string, name: string, role: Role): Promise<{ userId: string | null }>
  setRole(userId: string, role: Role): Promise<void>
  setEnabled(userId: string, enabled: boolean): Promise<void>
  /** Ends every session of the user on every device. */
  signOutEverywhere(userId: string): Promise<void>
  /** Demo account resets. */
  setPassword(userId: string, password: string): Promise<void>
  disableMfa(userId: string): Promise<void>
}

export function createClerkGateway(secretKey: string | undefined, redirectUrl?: string): AuthGateway {
  const missing = () => new Error("CLERK_SECRET_KEY is not set")
  const clerk = secretKey ? createClerkClient({ secretKey }) : null
  const api = () => {
    if (!clerk) throw missing()
    return clerk
  }
  return {
    async getProfile(userId) {
      const u = await api().users.getUser(userId)
      const primary = u.emailAddresses.find((e) => e.id === u.primaryEmailAddressId) ?? u.emailAddresses[0]
      const role = (u.publicMetadata as { role?: unknown })?.role
      return {
        email: primary?.emailAddress ?? "",
        emailVerified: primary?.verification?.status === "verified",
        name: [u.firstName, u.lastName].filter(Boolean).join(" ") || u.username || undefined,
        picture: u.hasImage ? u.imageUrl : undefined,
        ...(isRole(role) ? { role } : {}),
      }
    },
    async invite(email, _name, role) {
      const existing = (await api().users.getUserList({ emailAddress: [email], limit: 1 })).data[0]
      if (existing) {
        // Only a new account or an instructor's own can be (re)assigned here; never demote an admin or take over a learner.
        const current = (existing.publicMetadata as { role?: unknown })?.role
        if (current && current !== "Teacher" && current !== "Evaluator") throw badRequest("This email already belongs to another account role")
        await api().users.updateUserMetadata(existing.id, { publicMetadata: { role } })
        return { userId: existing.id }
      }
      await api().invitations.createInvitation({ emailAddress: email, publicMetadata: { role }, ignoreExisting: true, notify: true, ...(redirectUrl ? { redirectUrl } : {}) })
      return { userId: null }
    },
    async setRole(userId, role) {
      await api().users.updateUserMetadata(userId, { publicMetadata: { role } })
    },
    async setEnabled(userId, enabled) {
      await (enabled ? api().users.unbanUser(userId) : api().users.banUser(userId))
    },
    async signOutEverywhere(userId) {
      const sessions = (await api().sessions.getSessionList({ userId, status: "active" })).data
      await Promise.all(sessions.map((s) => api().sessions.revokeSession(s.id)))
    },
    async setPassword(userId, password) {
      await api().users.updateUser(userId, { password, skipPasswordChecks: true })
    },
    async disableMfa(userId) {
      await api().users.disableUserMFA(userId)
    },
  }
}
