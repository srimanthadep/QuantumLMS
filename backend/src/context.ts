import type { PaymentProvider } from "./payments/provider.js"
import type pg from "pg"
import type { AuthGateway } from "./auth/cognito.js"
import type { VerifyToken, TokenClaims } from "./auth/tokens.js"
import type { AuthUser } from "./auth/users.js"
import type { Config } from "./config.js"
import type { Db } from "./db/client.js"
import type { Storage } from "./storage/storage.js"
import type { LocalStorage } from "./storage/local.js"
import type { Gemini } from "./ai/gemini.js"

/** Everything a route needs. Built once at startup; tests build it with fakes for Cognito and storage. */
export interface AppContext {
  telemetry?: { startedAt:number; latencies:number[]; requests:number; errors:number }
  payments?: PaymentProvider
  config: Config
  pool: pg.Pool
  db: Db
  /** The Cognito user pool: accounts, starting passwords, blocking, sessions. */
  auth: AuthGateway
  verifyToken: VerifyToken
  resolveUser: (claims: TokenClaims) => Promise<AuthUser>
  storage: Storage
  /** Set when STORAGE_DRIVER=local: serves the signed upload and download links. */
  localStorage?: LocalStorage
  /** Tests pass a fake; otherwise the AI module builds a Gemini client from the config. */
  ai?: Gemini
}
