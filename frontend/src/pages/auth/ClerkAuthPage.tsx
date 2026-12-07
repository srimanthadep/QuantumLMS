import { Navigate, useSearchParams } from "react-router-dom"
import { SignIn, SignUp, useAuth } from "@clerk/react"
import { BookOpen, Radio, Sparkles, ShieldAlert } from "lucide-react"
import { Button } from "@/components/ui"
import { Skeleton } from "@/components/ui/skeleton"
import { ROLE_HOME, useSession } from "@/app/session"
import { isAuthConfigured } from "@/lib/auth"

const POINTS = [
  { icon: BookOpen, text: "Courses, notes and coding labs in one place" },
  { icon: Radio, text: "Live classes streamed right inside the app" },
  { icon: Sparkles, text: "Clover, your AI study companion" },
]

/** Only same-site paths are followed after sign-in. */
const safeRedirect = (raw: string | null) => (raw && raw.startsWith("/") && !raw.startsWith("//") && !raw.startsWith("/auth") ? raw : null)

/** Sign-in and sign-up, handled by Clerk inside the Quantum School of AI layout. */
export default function ClerkAuthPage({ mode }: { mode: "sign-in" | "sign-up" }) {
  const [params] = useSearchParams()
  const redirect = safeRedirect(params.get("redirect"))
  const session = useSession()
  const { isLoaded, isSignedIn } = useAuth()

  if (session.isAuthenticated) return <Navigate to={redirect ?? ROLE_HOME[session.role]} replace />
  const loading = isAuthConfigured && (!isLoaded || (isSignedIn && session.isLoading))

  return (
    <div className="grid min-h-dvh bg-background lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <aside className="relative hidden overflow-hidden bg-[#050505] p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div aria-hidden="true" className="pointer-events-none absolute -left-24 -top-24 h-96 w-96 rounded-full bg-primary/40 blur-3xl" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-32 right-0 h-96 w-96 rounded-full bg-fuchsia-500/20 blur-3xl" />
        <div className="relative flex items-center gap-3">
          <img src="/assets/logo.png" alt="" className="h-9 w-auto shrink-0 object-contain" />
          <div>
            <p className="text-base font-semibold">Quantum School of AI</p>
            <p className="text-caption text-white/60">Learning platform</p>
          </div>
        </div>
        <div className="relative max-w-md">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-white/60">Your learning space</p>
          <h1 className="mt-3 text-4xl font-semibold leading-tight">
            Learn with focus. <span className="text-white/55">Build what's next.</span>
          </h1>
          <ul className="mt-8 space-y-3">
            {POINTS.map(({ icon: Icon, text }) => (
              <li key={text} className="flex items-center gap-3 text-sm text-white/80">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/10">
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
                {text}
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-caption text-white/40">Secure sign-in by Clerk</p>
      </aside>

      <main className="flex items-center justify-center p-6 sm:p-10">
        <div className="flex w-full max-w-md flex-col items-center gap-6">
          <div className="flex items-center gap-3 lg:hidden">
            <img src="/assets/logo.png" alt="" className="h-8 w-auto shrink-0 object-contain" />
            <p className="text-base font-semibold text-foreground">Quantum School of AI</p>
          </div>
          {loading ? (
            // Same split layout as the loaded page, with a card shaped like Clerk's form, so nothing jumps.
            <div aria-busy="true" aria-label="Loading sign-in" className="w-full space-y-5 rounded-2xl border border-border bg-surface p-8 shadow-[var(--elev-sm)]">
              <div className="space-y-2 text-center">
                <Skeleton className="mx-auto h-5 w-44" />
                <Skeleton className="mx-auto h-3 w-56" />
              </div>
              <Skeleton className="h-10 w-full rounded-md" />
              <Skeleton className="mx-auto h-3 w-6" />
              <div className="space-y-2">
                <Skeleton className="h-3 w-32" />
                <Skeleton className="h-10 w-full rounded-md" />
              </div>
              <Skeleton className="h-10 w-full rounded-md" />
            </div>
          ) : !isAuthConfigured ? (
            <p role="alert" className="rounded-lg border border-danger/30 bg-danger-soft p-4 text-sm text-danger">
              Sign-in isn't configured. Set VITE_CLERK_PUBLISHABLE_KEY in frontend/.env.local.
            </p>
          ) : isSignedIn && session.error ? (
            // Clerk signed them in, but the school's API refused the account (disabled, unverified email …).
            <div role="alert" className="w-full rounded-2xl border border-border bg-surface p-6 text-center shadow-[var(--elev-sm)]">
              <ShieldAlert className="mx-auto h-8 w-8 text-warning" aria-hidden="true" />
              <h2 className="mt-3 text-lg font-semibold text-foreground">We couldn't open your account</h2>
              <p className="mt-1 text-sm text-muted-foreground">{session.error}</p>
              <Button className="mt-4" variant="secondary" onClick={session.logout}>
                Sign out and try another account
              </Button>
            </div>
          ) : mode === "sign-in" ? (
            <SignIn routing="path" path="/auth" signUpUrl="/sign-up" fallbackRedirectUrl={redirect ?? "/"} />
          ) : (
            <SignUp routing="path" path="/sign-up" signInUrl="/auth" fallbackRedirectUrl={redirect ?? "/"} />
          )}
        </div>
      </main>
    </div>
  )
}
