import { createRazorpay } from "./payments/razorpay.js"
import type { PaymentProvider } from "./payments/provider.js"
import { createRemoteJWKSet } from "jose"
import { createCognitoGateway, type AuthGateway } from "./auth/cognito.js"
import { createTokenVerifier, type VerifyToken } from "./auth/tokens.js"
import { resolveUser, type Onboard } from "./auth/users.js"
import type { Config } from "./config.js"
import type { AppContext } from "./context.js"
import { createDb, createPool } from "./db/client.js"
import type { Role } from "./db/schema.js"
import { onboardStudent } from "./modules/student/index.js"
import { onboardEvaluator } from "./modules/evaluator/index.js"
import { createLocalStorage } from "./storage/local.js"
import { createS3Storage } from "./storage/s3.js"
import type { Storage } from "./storage/storage.js"

/** Role -> what happens when a new account of that role signs in for the first time. */
function onboardingFor(config: Config, storage: Storage): Partial<Record<Role, Onboard>> {
  return {
    Student: (tx, user) => onboardStudent(tx, user, { config }),
    Evaluator: (tx, user) => onboardEvaluator(tx, user, { config, storage }),
  }
}

/** The configured file storage: S3 in AWS, the local disk in development. */
export function createStorage(config: Config): { storage: Storage; localStorage?: ReturnType<typeof createLocalStorage> } {
  if (config.STORAGE_DRIVER === "local") {
    const local = createLocalStorage({ dir: config.LOCAL_STORAGE_DIR, secret: config.UPLOAD_SIGNING_SECRET ?? "test-only-upload-secret" })
    return { storage: local, localStorage: local }
  }
  const credentials =
    config.S3_ACCESS_KEY_ID && config.S3_SECRET_ACCESS_KEY
      ? { accessKeyId: config.S3_ACCESS_KEY_ID, secretAccessKey: config.S3_SECRET_ACCESS_KEY }
      : undefined
  return {
    storage: createS3Storage({
      bucket: config.S3_BUCKET!,
      region: config.S3_REGION ?? "auto",
      endpoint: config.S3_ENDPOINT,
      credentials,
      prefix: config.S3_KEY_PREFIX,
    }),
  }
}

/** Wires the real dependencies. Tests pass overrides for Cognito, token verification and storage. */
export function createContext(config: Config, overrides: { payments?: PaymentProvider; auth?: AuthGateway; verifyToken?: VerifyToken; storage?: Storage } = {}): AppContext {
  // A runaway query fails after 30 s instead of holding one of the few pooled connections (migrations use their own pool).
  // Sent at connect, so Supabase's session pooler in development ignores them; a direct Postgres applies them.
  const pool = createPool(config, { statement_timeout: 30_000, idle_in_transaction_session_timeout: 60_000 })
  const db = createDb(pool)
  // The API can't check anyone's sign-in without the user pool; scripts and the media worker don't build a context.
  if (!overrides.verifyToken && !(config.COGNITO_USER_POOL_ID && config.COGNITO_CLIENT_ID)) throw new Error("COGNITO_USER_POOL_ID and COGNITO_CLIENT_ID are required (deploy/cognito-setup.sh prints them)")
  const auth = overrides.auth ?? createCognitoGateway(config)
  const verifyToken = overrides.verifyToken ?? createTokenVerifier({ issuer: config.cognitoIssuer, clientId: config.COGNITO_CLIENT_ID!, keys: createRemoteJWKSet(new URL(`${config.cognitoIssuer}/.well-known/jwks.json`)) })
  const { storage, localStorage } = overrides.storage ? { storage: overrides.storage, localStorage: undefined } : createStorage(config)
  const demoEmails = config.DEMO_MODE
    ? [config.DEMO_TEACHER_EMAIL, config.DEMO_STUDENT_EMAIL, config.DEMO_EVALUATOR_EMAIL, config.DEMO_SUPPORT_EMAIL, config.DEMO_ADMIN_EMAIL, config.DEMO_SUPER_ADMIN_EMAIL].map((e) => e.toLowerCase())
    : []
  return {
    config,
    payments: overrides.payments ?? createRazorpay(config),
    pool,
    db,
    auth,
    verifyToken,
    storage,
    localStorage,
    resolveUser: (claims) => resolveUser(db, auth, claims, { demoEmails, onboard: onboardingFor(config, storage) }),
  }
}
