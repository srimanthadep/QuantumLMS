import { resetPrivateSession } from "@/lib/sessionBoundary"
import { clearAll } from "@/lib/resource"
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useAuth, useUser } from "@clerk/react"
import * as Sentry from "@sentry/react"
import type { CurrentUser, UserRole } from "@/types"

/** Home route per role. */
export const ROLE_HOME: Record<UserRole, string> = {
  "Super Admin": "/super-admin",
  Admin: "/admin",
  Teacher: "/teacher",
  Student: "/student",
  Evaluator: "/evaluator/dashboard",
  Support: "/support",
}

const ROLES = Object.keys(ROLE_HOME) as UserRole[]
const SIGNED_OUT: CurrentUser = { id: "", name: "", role: "Student", email: "" }

interface SessionValue {
  /** True while Clerk loads or the API is asked who the signed-in person is. Guards wait instead of redirecting. */
  isLoading: boolean
  isAuthenticated: boolean
  role: UserRole
  user: CurrentUser
  /** Why the account couldn't be opened (for example, disabled by an admin). */
  error: string | null
  /** Signs out of Clerk on this device and clears cached data. */
  logout: () => void
  /** Roles belong to accounts now: switching means signing in with another account. */
  switchRole: (role: UserRole) => string
  /** Updates the signed-in user's display fields (portals sync them from their profile). */
  updateUser: (patch: Partial<Omit<CurrentUser, "role">>) => void
  /** Asks the API again (after a role change, for example). */
  refresh: () => Promise<void>
  /**
   * Restores demo data and reloads. Students and evaluators: the API restores the shared demo account (other
   * accounts get an error). Other roles: clears their locally stored demo data.
   */
  resetDemoData: () => Promise<void>
}

const SessionContext = createContext<SessionValue | null>(null)

interface MeResponse {
  id: string
  email: string
  full_name: string
  avatar_url: string | null
  role: string
}

/**
 * The signed-in person, from Clerk (are they signed in?) and the API (which account and role is that?). Sign-in itself
 * happens in Clerk's components; nothing about the session is stored by the app.
 */
export default function SessionProvider({ children }: { children: ReactNode }) {
  const { isLoaded, isSignedIn, userId, signOut } = useAuth()
  const { user: clerkUser } = useUser()
  const [user, setUser] = useState<CurrentUser>(SIGNED_OUT)
  const [loadedFor, setLoadedFor] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const asking = useRef<string | null>(null)

  const load = useCallback(async (forUser: string) => {
    asking.current = forUser
    try {
      const { api } = await import("@/lib/api")
      const me = await api.get<MeResponse>("/me", { bypassCache: true })
      if (asking.current !== forUser) return
      const role = (ROLES as string[]).includes(me.role) ? (me.role as UserRole) : "Student"
      setUser((prev) => ({ ...prev, id: me.id, email: me.email, name: me.full_name, role, avatar: me.avatar_url ?? prev.avatar }))
      setError(null)
    } catch (e) {
      if (asking.current !== forUser) return
      setUser(SIGNED_OUT)
      setError(e instanceof Error ? e.message : "Your account couldn't be opened.")
    } finally {
      if (asking.current === forUser) setLoadedFor(forUser)
    }
  }, [])

  // A new person signing in (or out) starts from a clean cache, so one account never sees another's data.
  useEffect(() => {
    if (!isLoaded) return
    if (!isSignedIn || !userId) {
      asking.current = null
      setUser(SIGNED_OUT)
      setLoadedFor(null)
      setError(null)
      return
    }
    if (loadedFor === userId || asking.current === userId) return
    resetPrivateSession()
    clearAll()
    setUser({ ...SIGNED_OUT, name: clerkUser?.fullName ?? "", email: clerkUser?.primaryEmailAddress?.emailAddress ?? "", avatar: clerkUser?.imageUrl })
    void load(userId)
  }, [isLoaded, isSignedIn, userId, loadedFor, load, clerkUser])

  const logout = useCallback(() => {
    resetPrivateSession()
    clearAll()
    asking.current = null
    setUser(SIGNED_OUT)
    setLoadedFor(null)
    void signOut().catch(() => undefined)
  }, [signOut])

  const switchRole = useCallback(
    (role: UserRole) => {
      logout()
      return `/auth?role=${encodeURIComponent(role)}`
    },
    [logout],
  )

  const updateUser = useCallback((patch: Partial<Omit<CurrentUser, "role">>) => {
    setUser((s) => ((Object.keys(patch) as (keyof typeof patch)[]).some((k) => patch[k] !== s[k]) ? { ...s, ...patch } : s))
  }, [])

  const refresh = useCallback(async () => {
    if (userId) await load(userId)
  }, [userId, load])

  const role = user.role
  const resetDemoData = useCallback(async () => {
    if (role === "Student" || role === "Evaluator") {
      const { api } = await import("@/lib/api")
      await api.post(role === "Student" ? "/student/demo/reset" : "/evaluator/demo/reset", {}, "The demo data couldn't be reset.")
    }
    try {
      const keep = new Set(["app_theme_mode", "app_theme_accent", "quantum_shell_collapsed"])
      Object.keys(localStorage)
        .filter((k) => !keep.has(k) && (k.startsWith("quantum") || k.startsWith("evaluator") || k.startsWith("support")))
        .forEach((k) => localStorage.removeItem(k))
    } catch {
      // ignore
    }
    window.location.reload()
  }, [role])

  const isLoading = !isLoaded || (Boolean(isSignedIn) && loadedFor !== userId)
  const isAuthenticated = Boolean(isSignedIn) && loadedFor === userId && !error && Boolean(user.id)

  // Tag Sentry errors with who hit them: the id and role only, never the name or email.
  useEffect(() => {
    Sentry.setUser(isAuthenticated ? { id: user.id } : null)
    Sentry.setTag("role", isAuthenticated ? role : "signed-out")
  }, [isAuthenticated, user.id, role])

  const value = useMemo<SessionValue>(
    () => ({ isLoading, isAuthenticated, role, user, error, logout, switchRole, updateUser, refresh, resetDemoData }),
    [isLoading, isAuthenticated, role, user, error, logout, switchRole, updateUser, refresh, resetDemoData],
  )
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
}

export function useSession(): SessionValue {
  const ctx = useContext(SessionContext)
  if (!ctx) throw new Error("useSession must be used inside <SessionProvider>")
  return ctx
}
