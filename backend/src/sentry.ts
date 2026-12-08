import * as Sentry from "@sentry/node"
import type { Config } from "./config.js"

/**
 * Error reporting to Sentry. Off unless SENTRY_DSN is set. Errors only (no tracing); Sentry's default integrations
 * already report uncaught exceptions and unhandled rejections, so callers only capture errors they catch themselves.
 */
export function initSentry(config: Config, service: "api" | "media-worker") {
  if (!config.SENTRY_DSN || config.NODE_ENV === "test") return
  Sentry.init({
    dsn: config.SENTRY_DSN,
    environment: config.SENTRY_ENVIRONMENT ?? config.NODE_ENV,
    initialScope: { tags: { service } },
    // Headers carry the Clerk bearer token; bodies, cookies and query strings can hold answers and personal data.
    // Only the user id we attach ourselves goes to Sentry.
    dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false },
  })
}

export { Sentry }
