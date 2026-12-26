import React from "react"
import ReactDOM from "react-dom/client"
import { BrowserRouter } from "react-router-dom"
import * as Sentry from "@sentry/react"
import { MotionConfig } from "framer-motion"
import App from "./App"
import ThemeProvider from "./app/ThemeProvider"
import SessionProvider from "./app/session"
import ToastProvider from "./components/ui/toast"
import { NotificationProvider } from "./context/NotificationContext"
import { duration, ease } from "./lib/motion"
import "./index.css"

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
    </BrowserRouter>
  </React.StrictMode>,
)