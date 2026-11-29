import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { CloudOff, RotateCcw } from "lucide-react"
import { Button, EmptyState } from "@/components/ui"
import { toApiError } from "@/lib/api"
import { isAuthConfigured } from "@/lib/auth"
import { useSession } from "./session"
import RouteFallback from "./RouteFallback"

type GateState = { status: "checking" } | { status: "ready"; uid: string } | { status: "error"; message: string }

export function FullPageError({ title, message, onRetry, onBack }: { title: string; message: string; onRetry: () => void; onBack?: () => void }) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-background p-6">
      <EmptyState
        icon={<CloudOff aria-hidden="true" />}
        title={title}
        description={message}
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <Button onClick={onRetry} leftIcon={<RotateCcw aria-hidden="true" />}>
              Try again
            </Button>
            {onBack && (
              <Button variant="ghost" onClick={onBack}>
                Back to sign in
              </Button>
            )}
          </div>
        }
      />
    </div>
  )
}

interface AuthGateProps {
  /** Loads the portal's own profile; its id scopes the portal's cached data. */
  load: () => Promise<{ id: string }>
  /** Heading of the error screen, e.g. "The student portal can't connect". */
  errorTitle: string
  children: (uid: string) => ReactNode
}

/** Requires a Clerk session before rendering a portal, then loads the portal's profile. */
export default function AuthGate({ load, errorTitle, children }: AuthGateProps) {
  const session = useSession()
  const navigate = useNavigate()
  const location = useLocation()
  const [state, setState] = useState<GateState>({ status: "checking" })
  const sessionRef = useRef(session)
  sessionRef.current = session
  const hereRef = useRef("")
  hereRef.current = location.pathname + location.search
  const loadRef = useRef(load)
  loadRef.current = load

  const toSignIn = useCallback(() => {
    sessionRef.current.logout()
    navigate(`/auth?redirect=${encodeURIComponent(hereRef.current || "/")}`, { replace: true })
  }, [navigate])

  const check = useCallback(async () => {
    setState({ status: "checking" })
    if (!isAuthConfigured) {
      setState({ status: "error", message: "Sign-in isn't configured. Set VITE_CLERK_PUBLISHABLE_KEY in frontend/.env.local." })
      return
    }
    try {
      const profile = await loadRef.current()
      setState({ status: "ready", uid: profile.id })
    } catch (e) {
      const err = toApiError(e, "We couldn't sign you in.")
      if (err.status === 401 || err.status === 403) {
        toSignIn()
        return
      }
      setState({ status: "error", message: err.message })
    }
  }, [toSignIn])

  // Runs once the session is known; signing out (here or in another tab) sends the person back to sign in.
  const { isLoading, isAuthenticated, user } = session
  useEffect(() => {
    if (isLoading) return
    if (!isAuthenticated) {
      toSignIn()
      return
    }
    void check()
  }, [isLoading, isAuthenticated, user.id, check, toSignIn])

  if (isLoading || state.status === "checking") return <RouteFallback />
  if (state.status === "error") return <FullPageError title={errorTitle} message={state.message} onRetry={() => void check()} onBack={toSignIn} />
  return <>{children(state.uid)}</>
}
