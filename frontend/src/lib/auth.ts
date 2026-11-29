/**
 * Clerk, seen from code outside React (the API client, the WebSocket client, services). Components use Clerk's hooks;
 * these helpers read the same Clerk instance that <ClerkProvider> loads onto window.Clerk.
 */
interface ClerkLike {
  loaded: boolean
  session?: { getToken: () => Promise<string | null> } | null
  user?: { id: string; primaryEmailAddress?: { emailAddress: string } | null } | null
  signOut: () => Promise<void>
}

const clerk = () => (globalThis as { Clerk?: ClerkLike }).Clerk

export const publishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string | undefined
export const isAuthConfigured = Boolean(publishableKey)

/** Resolves once Clerk has loaded (or after 15 s, when it never will). */
async function ready(): Promise<ClerkLike | undefined> {
  for (let i = 0; i < 150; i++) {
    const c = clerk()
    if (c?.loaded) return c
    await new Promise((r) => setTimeout(r, 100))
  }
  return clerk()
}

/** A fresh session token for the API (Clerk refreshes it before it expires). Null when signed out. */
export async function accessToken(): Promise<string | null> {
  const c = await ready()
  try {
    return (await c?.session?.getToken()) ?? null
  } catch {
    return null
  }
}

export async function currentSignIn(): Promise<{ userId: string; email: string } | null> {
  const c = await ready()
  const u = c?.user
  return u ? { userId: u.id, email: (u.primaryEmailAddress?.emailAddress ?? "").toLowerCase() } : null
}

/** Signs out of Clerk on this device. */
export async function signOutHere() {
  await (await ready())?.signOut().catch(() => undefined)
}
