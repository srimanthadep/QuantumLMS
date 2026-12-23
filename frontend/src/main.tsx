import React from "react"
import ReactDOM from "react-dom/client"
import { BrowserRouter, useNavigate } from "react-router-dom"
import { ClerkProvider } from "@clerk/react"
import * as Sentry from "@sentry/react"
import type { ReactNode } from "react"
import { MotionConfig } from "framer-motion"
import App from "./App"
import ThemeProvider from "./app/ThemeProvider"
import SessionProvider from "./app/session"
import ToastProvider from "./components/ui/toast"
import { NotificationProvider } from "./context/NotificationContext"
import { duration, ease } from "./lib/motion"
import { publishableKey } from "./lib/auth"
import "./index.css"

/** Clerk drives sign-in; its components navigate with the app's router instead of full page loads. */
function ClerkWithRouter({ children }: { children: ReactNode }) {
  const navigate = useNavigate()
  return (
    <ClerkProvider
      publishableKey={publishableKey ?? ""}
      afterSignOutUrl="/auth"
      signInUrl="/auth"
      signUpUrl="/sign-up"
      routerPush={(to) => navigate(to)}
      routerReplace={(to) => navigate(to, { replace: true })}
      localization={{
        signIn: { start: { title: "Welcome back", subtitle: "Sign in to continue learning." } },
        signUp: { start: { title: "Create your account", subtitle: "Join Quantum School of AI." } },
      }}
      appearance={{
        // The app's tokens, so the sign-in card follows light/dark and the chosen accent.
        variables: {
          colorPrimary: "var(--primary)",
          colorPrimaryForeground: "var(--primary-foreground)",
          colorBackground: "var(--surface)",
          colorInput: "var(--surface-2)",
          colorForeground: "var(--foreground)",
          colorMutedForeground: "var(--muted-foreground)",
          colorBorder: "var(--border)",
          colorNeutral: "var(--foreground)",
          borderRadius: "0.75rem",
          fontFamily: "inherit",
        },
        elements: { cardBox: "shadow-[var(--elev-md)] border border-border", footer: "bg-transparent" },
      }}
    >
      {children}
    </ClerkProvider>
  )
}

// Error reporting (Sentry project quantumlms-web). Off unless VITE_SENTRY_DSN is set. Errors only: no tracing or replay.
const sentryDsn = import.meta.env.VITE_SENTRY_DSN as string | undefined
if (sentryDsn) {
  Sentry.init({
    dsn: sentryDsn,
    environment: (import.meta.env.VITE_SENTRY_ENVIRONMENT as string | undefined) ?? import.meta.env.MODE,
    // No IP, cookies, headers, bodies or query strings; session.tsx attaches the user id.
    dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false },
  })
}
const reportReactError = sentryDsn ? Sentry.reactErrorHandler() : undefined

ReactDOM.createRoot(document.getElementById("root")!, {
  // Render errors, including ones an error boundary shows a fallback for.
  onUncaughtError: reportReactError,
  onCaughtError: reportReactError,
}).render(
  <React.StrictMode>
    <BrowserRouter>
      <ClerkWithRouter>
      <ThemeProvider>
        <MotionConfig reducedMotion="user" transition={{ duration: duration.base, ease: ease.out }}>
          <SessionProvider>
            <ToastProvider>
              <NotificationProvider>
                <App />
              </NotificationProvider>
            </ToastProvider>
          </SessionProvider>
        </MotionConfig>
      </ThemeProvider>
      </ClerkWithRouter>
    </BrowserRouter>
  </React.StrictMode>,
)