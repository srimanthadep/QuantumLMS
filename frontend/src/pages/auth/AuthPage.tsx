import { useEffect, useState, type FormEvent, type ReactNode } from "react"
import { Link, Navigate, useSearchParams } from "react-router-dom"
import { motion } from "framer-motion"
import { ShieldAlert } from "lucide-react"
import { Button } from "@/components/ui"
import Field from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import PasswordInput from "@/components/ui/password-input"
import { ROLE_HOME, useSession } from "@/app/session"
import { AuthError, chooseNewPassword, confirmSignUp, forgotPassword, isAuthConfigured, MIN_PASSWORD, passwordProblem, resendCode, resetPassword, signIn, signUp, useSignedInId } from "@/lib/auth"
import { fadeUp, transition } from "@/lib/motion"
import LogoLearner from "./LogoLearner"

type Step = "sign-in" | "new-password" | "forgot" | "reset" | "sign-up" | "confirm"
type FieldName = "username" | "password" | "fullName" | "email" | "code" | "next" | "repeat"

const STEPS: Record<Step, { title: string; text?: string; fields: FieldName[]; action: string }> = {
  "sign-in": { title: "Sign in to your classes", fields: ["username", "password"], action: "Sign in" },
  "new-password": { title: "Choose your password", text: "You signed in with your starting password. Replace it with one only you know.", fields: ["next", "repeat"], action: "Save and continue" },
  forgot: { title: "Forgot your password?", text: "Enter your username and we'll email you a code.", fields: ["username"], action: "Email me a code" },
  reset: { title: "Check your email", text: "Enter the code we sent you and choose a new password.", fields: ["code", "next", "repeat"], action: "Change password" },
  "sign-up": { title: "Create your account", fields: ["fullName", "email", "username", "next", "repeat"], action: "Create account" },
  confirm: { title: "Check your email", text: "Enter the code we sent you to confirm your email address.", fields: ["code"], action: "Confirm" },
}

const FIELDS: Record<FieldName, { label: string; autoComplete: string; type?: string; placeholder?: string; password?: boolean; hint?: string; maxLength?: number; inputMode?: "numeric" }> = {
  username: { label: "Username", autoComplete: "username", placeholder: "firstname.lastname", maxLength: 64 },
  password: { label: "Password", autoComplete: "current-password", password: true },
  fullName: { label: "Full name", autoComplete: "name", maxLength: 120 },
  email: { label: "Email", autoComplete: "email", type: "email", maxLength: 200 },
  code: { label: "Code", autoComplete: "one-time-code", inputMode: "numeric", maxLength: 10 },
  next: { label: "New password", autoComplete: "new-password", password: true, hint: `At least ${MIN_PASSWORD} characters.` },
  repeat: { label: "Repeat password", autoComplete: "new-password", password: true },
}

const EMPTY: Record<FieldName, string> = { username: "", password: "", fullName: "", email: "", code: "", next: "", repeat: "" }

/** Only same-site paths are followed after sign-in. */
const safeRedirect = (raw: string | null) => (raw && raw.startsWith("/") && !raw.startsWith("//") && !raw.startsWith("/auth") ? raw : null)

const linkClass = "rounded font-medium text-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-ring"

/** One form for every step of signing in and signing up; what each step asks for is in STEPS. */
function AuthForm({ mode, search }: { mode: "sign-in" | "sign-up"; search: string }) {
  const [step, setStep] = useState<Step>(mode)
  const [values, setValues] = useState(EMPTY)
  const [challenge, setChallenge] = useState<{ username: string; session: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const { title, text, fields, action } = STEPS[step]

  const go = (to: Step, message: string | null = null) => {
    setStep(to)
    setError(null)
    setNotice(message)
    setValues((v) => ({ ...v, code: "", next: "", repeat: "" }))
  }

  /** Signs in and, for a starting password, moves on to choosing a new one. */
  const enter = async (password: string) => {
    const next = await signIn(values.username, password)
    if (next) {
      setChallenge(next)
      go("new-password")
    }
  }

  const run: Record<Step, () => Promise<void>> = {
    "sign-in": async () => {
      try {
        await enter(values.password)
      } catch (e) {
        if ((e as AuthError).code !== "UserNotConfirmedException") throw e
        await resendCode(values.username)
        go("confirm")
      }
    },
    "new-password": async () => {
      try {
        await chooseNewPassword(challenge!, values.next)
      } catch (e) {
        // The step is only open for a few minutes.
        if ((e as AuthError).code !== "NotAuthorizedException") throw e
        setValues(EMPTY)
        setStep("sign-in")
        throw e
      }
    },
    forgot: async () => {
      await forgotPassword(values.username)
      go("reset")
    },
    reset: async () => {
      await resetPassword(values.username, values.code, values.next)
      await enter(values.next)
    },
    "sign-up": async () => {
      await signUp({ ...values, password: values.next })
      setValues((v) => ({ ...v, password: v.next }))
      go("confirm")
    },
    confirm: async () => {
      await confirmSignUp(values.username, values.code)
      await enter(values.password)
    },
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    const problem = fields.includes("next") ? passwordProblem(values.next, values.repeat, step === "new-password" ? values.password : "") : null
    setError(problem)
    setNotice(null)
    if (problem) return
    setBusy(true)
    try {
      await run[step]()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.")
    } finally {
      setBusy(false)
    }
  }

  const sendAgain = async () => {
    setError(null)
    try {
      await (step === "reset" ? forgotPassword(values.username) : resendCode(values.username))
      setNotice("We sent a new code.")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't send a new code.")
    }
  }

  let intro: ReactNode = text
  if (step === "sign-in") intro = <>New here? <Link className={linkClass} to={`/sign-up${search}`}>Create an account</Link></>
  if (step === "sign-up") intro = <>Already have an account? <Link className={linkClass} to={`/auth${search}`}>Sign in</Link></>

  return (
    <form onSubmit={submit} className="space-y-8">
      <div>
        <h1 className="text-balance text-h2 font-semibold text-foreground sm:text-h1">{title}</h1>
        <p className="mt-3 text-body-lg text-muted-foreground">{intro}</p>
      </div>
      <div className="space-y-5">
        {/* Password managers save the new password under this name. */}
        {!fields.includes("username") && <input type="hidden" autoComplete="username" value={values.username} readOnly />}
        {fields.map((key, i) => {
          const { label, password, hint, ...input } = FIELDS[key]
          const Control = password ? PasswordInput : Input
          return (
            <Field
              key={`${step}-${key}`}
              label={step === "sign-up" && key === "next" ? "Password" : label}
              hint={hint}
              aside={step === "sign-in" && key === "password" ? <button type="button" className={`${linkClass} text-sm`} onClick={() => go("forgot")}>Forgot password?</button> : undefined}
            >
              <Control {...input} required autoFocus={i === 0} autoCapitalize="none" spellCheck={false} className="h-12 text-body-lg" value={values[key]} onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))} />
            </Field>
          )
        })}
        {error && <p role="alert" className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2.5 text-sm text-danger">{error}</p>}
        {notice && <p role="status" className="text-sm text-success">{notice}</p>}
        <Button type="submit" loading={busy} className="h-12 w-full text-body-lg">{action}</Button>
      </div>
      {step !== "sign-in" && step !== "sign-up" && (
        <div className="flex flex-wrap justify-between gap-x-6 gap-y-2 text-sm">
          <button type="button" className={linkClass} onClick={() => go("sign-in")}>Back to sign in</button>
          {(step === "reset" || step === "confirm") && <button type="button" className={linkClass} onClick={() => void sendAgain()}>Send a new code</button>}
        </div>
      )}
    </form>
  )
}

/** Sign-in and sign-up inside the Quantum School of AI layout. */
export default function AuthPage({ mode }: { mode: "sign-in" | "sign-up" }) {
  const [params] = useSearchParams()
  const redirect = safeRedirect(params.get("redirect"))
  const session = useSession()
  const signedIn = Boolean(useSignedInId())
  useEffect(() => {
    document.title = `${mode === "sign-in" ? "Sign in" : "Create your account"} · Quantum School of AI`
    return () => { document.title = "Quantum School of AI" }
  }, [mode])

  if (session.isAuthenticated) return <Navigate to={redirect ?? ROLE_HOME[session.role]} replace />

  return (
    <div className="relative min-h-dvh bg-background lg:grid lg:grid-cols-[minmax(30rem,2fr)_3fr]">
      <div className="absolute left-6 top-6 z-10 flex items-center gap-3 sm:left-12 lg:left-[6vw] lg:top-10">
        <img src="/assets/logo.png" alt="" className="h-8 w-auto shrink-0" />
        <p className="font-semibold text-foreground">Quantum School of AI</p>
      </div>
      <LogoLearner className="h-60 pt-20 lg:sticky lg:top-0 lg:order-last lg:h-dvh lg:pt-0" />

      <main className="flex items-center px-6 pb-12 pt-6 sm:px-12 lg:py-28 lg:pl-[6vw] lg:pr-0">
        <motion.div key={mode} variants={fadeUp} initial="hidden" animate="show" transition={transition.slow} className="mx-auto w-full max-w-md lg:mx-0">
          {!isAuthConfigured ? (
            <p role="alert" className="rounded-lg border border-danger/30 bg-danger-soft p-4 text-sm text-danger">
              Sign-in isn't configured. Set VITE_COGNITO_CLIENT_ID in frontend/.env.local.
            </p>
          ) : signedIn && session.error ? (
            // The password was right, but the school's API refused the account (disabled, unverified email …).
            <div role="alert" className="w-full rounded-2xl border border-border bg-surface p-6 text-center shadow-[var(--elev-sm)]">
              <ShieldAlert className="mx-auto h-8 w-8 text-warning" aria-hidden="true" />
              <h2 className="mt-3 text-lg font-semibold text-foreground">We couldn't open your account</h2>
              <p className="mt-1 text-sm text-muted-foreground">{session.error}</p>
              <Button className="mt-4" variant="secondary" onClick={session.logout}>
                Sign out and try another account
              </Button>
            </div>
          ) : signedIn ? (
            <p role="status" className="text-sm text-muted-foreground">Opening your account…</p>
          ) : (
            <AuthForm mode={mode} search={params.size ? `?${params}` : ""} />
          )}
        </motion.div>
      </main>
    </div>
  )
}
