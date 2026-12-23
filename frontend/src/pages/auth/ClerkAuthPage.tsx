import { Navigate, useSearchParams } from "react-router-dom"
import { SignIn, SignUp, useAuth } from "@clerk/react"
import { motion } from "framer-motion"
import { ShieldAlert } from "lucide-react"
import { Button } from "@/components/ui"
import { Skeleton } from "@/components/ui/skeleton"
import { ROLE_HOME, useSession } from "@/app/session"
import { isAuthConfigured } from "@/lib/auth"
import { fadeUp, transition } from "@/lib/motion"
import AuthShowcase from "./AuthShowcase"

// "&&" outranks the styles Clerk adds per state, which draw borders as shadows.
const field = {
  "&&": { height: "2.75rem", borderRadius: "var(--radius-md)", color: "var(--foreground)", boxShadow: "0 0 0 1px var(--auth-line)", transition: "box-shadow 150ms, background-color 150ms" },
  "&&:hover": { boxShadow: "0 0 0 1px color-mix(in srgb, var(--border-strong) 60%, transparent)" },
  "&&:focus-visible": { boxShadow: "0 0 0 1px var(--ring), 0 0 0 4px var(--primary-soft) !important" },
  "&&[data-feedback=error]": { boxShadow: "0 0 0 1px var(--danger) !important" },
  "&&[data-feedback=error]:focus-visible": { boxShadow: "0 0 0 1px var(--danger), 0 0 0 4px var(--danger-soft) !important" },
}
const link = { color: "var(--primary-text)", "&:hover": { color: "var(--primary-text)" } }
const tactile = "0 0 0 1px var(--btn-ring), 0 1px 2px rgb(0 0 0 / 0.06), inset 0 1px 0 0 var(--btn-bg)"

/** Clerk's form without its card, using the app's fields and primary button. Objects, because Clerk's own styles beat utility classes. */
const appearance = {
  elements: {
    // Clerk's buttons redefine --border for themselves, so the hairline colour is read here.
    rootBox: { width: "100%", "--auth-line": "var(--border)" },
    cardBox: { width: "100%", maxWidth: "none", border: 0, borderRadius: 0, boxShadow: "none", overflow: "visible" },
    card: { padding: 0, gap: "1.75rem", background: "transparent", border: 0, borderRadius: 0, boxShadow: "none" },
    header: { textAlign: "left", alignItems: "flex-start", gap: "0.375rem" },
    headerTitle: { fontSize: "1.75rem", lineHeight: "2.125rem", letterSpacing: "-0.02em", fontWeight: 600 },
    headerSubtitle: { fontSize: "0.875rem" },
    socialButtonsBlockButton: { ...field, background: "var(--surface)", "&:hover": { background: "var(--surface-2)" } },
    socialButtonsBlockButtonText: { color: "var(--foreground)", fontSize: "0.875rem" },
    dividerLine: { background: "var(--border)" },
    formFieldInput: field,
    formFieldAction: link,
    formButtonPrimary: {
      "&&": {
        height: "2.75rem",
        fontSize: "0.875rem",
        borderRadius: "var(--radius-md)",
        background: "linear-gradient(to bottom, var(--btn-grad-start), var(--btn-grad-end))",
        boxShadow: tactile,
        transition: "filter 150ms, transform 150ms",
      },
      "&&::after": { display: "none" },
      "&&:hover": { filter: "brightness(1.08)" },
      "&&:active": { transform: "scale(0.985)" },
      "&&:focus-visible": { boxShadow: "0 0 0 2px var(--background), 0 0 0 4px var(--ring)" },
    },
    buttonArrowIcon: { transition: "transform 200ms", "button:hover &": { transform: "translateX(3px)" } },
    footer: { background: "none", "& > *": { padding: "1.25rem 0 0", border: 0 } },
    footerAction: { margin: 0 },
    footerActionLink: link,
  },
} as const

/** Only same-site paths are followed after sign-in. */
const safeRedirect = (raw: string | null) => (raw && raw.startsWith("/") && !raw.startsWith("//") && !raw.startsWith("/auth") ? raw : null)

/** Shaped like Clerk's form, so nothing jumps when it arrives. */
function FormSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading sign-in" className="w-full space-y-7">
      <div className="space-y-3">
        <Skeleton className="h-7 w-44" />
        <Skeleton className="h-3.5 w-60" />
      </div>
      <Skeleton className="h-11 w-full rounded-md" />
      <Skeleton className="h-px w-full" />
      <div className="space-y-2">
        <Skeleton className="h-3.5 w-32" />
        <Skeleton className="h-11 w-full rounded-md" />
      </div>
      <Skeleton className="h-11 w-full rounded-md" />
    </div>
  )
}

/** Sign-in and sign-up, handled by Clerk inside the Quantum School of AI layout. */
export default function ClerkAuthPage({ mode }: { mode: "sign-in" | "sign-up" }) {
  const [params] = useSearchParams()
  const redirect = safeRedirect(params.get("redirect"))
  const session = useSession()
  const { isLoaded, isSignedIn } = useAuth()

  if (session.isAuthenticated) return <Navigate to={redirect ?? ROLE_HOME[session.role]} replace />
  const loading = isAuthConfigured && (!isLoaded || (isSignedIn && session.isLoading))

  return (
    <div className="grid min-h-dvh bg-background lg:grid-cols-2">
      <AuthShowcase />

      <main className="flex items-center justify-center p-6 sm:p-10">
        <motion.div
          key={mode}
          variants={fadeUp}
          initial="hidden"
          animate="show"
          transition={transition.slow}
          className="flex w-full max-w-sm flex-col gap-10"
        >
          <div className="flex items-center gap-3 lg:hidden">
            <img src="/assets/logo.png" alt="" className="h-7 w-auto shrink-0" />
            <p className="text-sm font-semibold text-foreground">Quantum School of AI</p>
          </div>
          {loading ? (
            <FormSkeleton />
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
            <SignIn routing="path" path="/auth" signUpUrl="/sign-up" fallbackRedirectUrl={redirect ?? "/"} appearance={appearance} fallback={<FormSkeleton />} />
          ) : (
            <SignUp routing="path" path="/sign-up" signInUrl="/auth" fallbackRedirectUrl={redirect ?? "/"} appearance={appearance} fallback={<FormSkeleton />} />
          )}
        </motion.div>
      </main>
    </div>
  )
}
