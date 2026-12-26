import { readFileSync } from "node:fs"
import { z } from "zod"

/**
 * Every setting comes from the environment (a git-ignored .env file in development, the task definition and Secrets
 * Manager in AWS). Parsed once at startup so a bad value fails fast with a readable message.
 */
const bool = z
  .enum(["true", "false", "1", "0"])
  .transform((v) => v === "true" || v === "1")

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  HOST: z.string().default("0.0.0.0"),
  /** Public base URL of this API, used to build local upload links. */
  PUBLIC_API_URL: z.string().url().default("http://localhost:4000"),
  /** Comma-separated browser origins allowed to call the API. */
  CORS_ORIGINS: z.string().default("http://localhost:8443"),
  /** How many proxies sit in front of the API and may set X-Forwarded-For: 1 for the Vite dev proxy, 2 for CloudFront + ALB. */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  /** Sentry error reporting (project quantumlms-api). Unset turns it off. */
  SENTRY_DSN: z.string().url().optional(),
  /** Defaults to NODE_ENV; set e.g. "staging" to tell environments apart in Sentry. */
  SENTRY_ENVIRONMENT: z.string().optional(),

  DATABASE_URL: z.string().min(1, "DATABASE_URL is required (postgres://user:password@host:5432/db)"),
  /** require: TLS without certificate checks; verify: TLS checked against DATABASE_CA_CERT; disable: no TLS. */
  DATABASE_SSL: z.enum(["require", "verify", "disable"]).default("verify"),
  /** PEM text or a path to a PEM file (Supabase: Database settings > SSL certificate). */
  DATABASE_CA_CERT: z.string().optional(),
  DATABASE_POOL_MAX: z.coerce.number().int().positive().default(5),

  /** Amazon Cognito (sign-in). The user pool, and the app client the website signs in with. On AWS the server's IAM role gives access. */
  COGNITO_REGION: z.string().default("ap-south-1"),
  COGNITO_USER_POOL_ID: z.string().min(1).optional(),
  COGNITO_CLIENT_ID: z.string().min(1).optional(),
  /** Local emulator (npm run cognito:local). Never set in production. */
  COGNITO_ENDPOINT: z.string().url().optional(),
  /** Starting password for new accounts, replaced at the first sign-in. Unset gives everyone their own random one. */
  INITIAL_PASSWORD: z.string().min(6).optional(),

  STORAGE_DRIVER: z.enum(["s3", "local"]).default("local"),
  S3_BUCKET: z.string().optional(),
  S3_REGION: z.string().optional(),
  /** Override for S3-compatible storage (MinIO, LocalStack, Cloudflare R2). */
  S3_ENDPOINT: z.string().url().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  /** Folder for this environment's files, e.g. "dev/" when development shares production's bucket. Empty in production. */
  S3_KEY_PREFIX: z.string().regex(/^([a-z0-9-]+\/)?$/, "S3_KEY_PREFIX must look like dev/").optional(),
  LOCAL_STORAGE_DIR: z.string().default(".data/uploads"),
  /** Signs local upload and download links. Required with STORAGE_DRIVER=local outside tests. */
  UPLOAD_SIGNING_SECRET: z.string().min(16).optional(),

  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
  PAYMENT_RESERVATION_MINUTES: z.coerce.number().int().min(1).max(60).default(15),
  PAYMENT_SWEEP_SECONDS: z.coerce.number().int().min(0).default(30),
  PAYMENT_HTTP_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(15000),
  REPLAY_ENABLED: bool.default(true),
  /** Google Gemini key for the AI features; without it they answer "not set up". */
  GEMINI_API_KEY: z.string().min(10).optional(),
  /** Comma-separated models to try in order (defaults suit the free tier). */
  GEMINI_MODELS: z.string().optional(),
  /** AI requests allowed per UTC day: for the whole school, and for each user. Counted in the database. */
  AI_DAILY_REQUESTS: z.coerce.number().int().min(1).default(2000),
  AI_USER_DAILY_REQUESTS: z.coerce.number().int().min(1).default(100),
  /** How often expired uploads, superseded video files and old AI counters are deleted. 0 turns it off. */
  CLEANUP_SWEEP_SECONDS: z.coerce.number().int().min(0).default(3600),
  /** QuantumLive: the self-hosted LiveKit server browsers connect to (ws:// locally, wss:// in production). */
  LIVEKIT_URL: z.string().regex(/^wss?:\/\//, "LIVEKIT_URL must start with ws:// or wss://").optional(),
  LIVEKIT_API_KEY: z.string().min(3).optional(),
  LIVEKIT_API_SECRET: z.string().min(32).optional(),
  MEDIA_MAX_UPLOAD_BYTES: z.coerce.number().int().positive().max(5 * 1024 ** 3).default(5 * 1024 ** 3),
  MEDIA_MAX_DURATION_SECONDS: z.coerce.number().int().positive().default(8 * 3600),
  MEDIA_TEMP_BUDGET_BYTES: z.coerce.number().int().positive().default(16 * 1024 ** 3),
  MEDIA_JOB_TIMEOUT_SECONDS: z.coerce.number().int().positive().default(6 * 3600),
  MEDIA_LEASE_SECONDS: z.coerce.number().int().min(30).default(120),
  MEDIA_POLL_SECONDS: z.coerce.number().int().min(1).default(5),
  MEDIA_PYTHON: z.string().default("python3"),
  MEDIA_MODEL_PATH: z.string().default("/opt/models/whisper-small"),
  /** Groq's hosted Whisper; when unset, too big for one request, or failing, the local model above is used. */
  GROQ_API_KEY: z.string().optional(),
  GROQ_WHISPER_MODEL: z.string().default("whisper-large-v3-turbo"),
  MEDIA_FFMPEG: z.string().default("ffmpeg"),
  MEDIA_FFPROBE: z.string().default("ffprobe"),
  CAMPUS_TZ: z.string().default("Asia/Kolkata"),
  /** Demo accounts, quick-launch sign-in and "Reset demo data". */
  DEMO_MODE: bool.default(false),
  DEMO_STUDENT_EMAIL: z.string().email().default("niharika@lms.com"),
  DEMO_EVALUATOR_EMAIL: z.string().email().default("eval@lms.com"),
  DEMO_TEACHER_EMAIL: z.string().email().default("shanmuk@lms.com"),
  DEMO_SUPPORT_EMAIL: z.string().email().default("maheshwar@lms.com"),
  DEMO_ADMIN_EMAIL: z.string().email().default("admin@lms.com"),
  DEMO_SUPER_ADMIN_EMAIL: z.string().email().default("superadmin@lms.com"),
  /** Grade quiz attempts that ran out of time while the student was away (seconds between runs, 0 = off). */
  SCHEDULE_SWEEP_SECONDS: z.coerce.number().int().min(0).default(60),
  NOTIFICATION_SWEEP_SECONDS: z.coerce.number().int().min(0).default(15),
  REALTIME_POLL_MS: z.coerce.number().int().min(0).default(1000),
  /** Class reminder emails (Resend); off without a key. EMAIL_FROM's domain must be verified in Resend. */
  RESEND_API_KEY: z.string().min(1).optional(),
  EMAIL_FROM: z.string().regex(/^[^<>]+ <[^<>\s@]+@[^<>\s@]+>$/, "Use the form Name <address@domain>").default("Quantum School of AI <classes@lms.quantumschool.ai>"),
  SESSION_REMINDER_MINUTES: z.coerce.number().int().min(1).max(1440).default(30),
  ASSESSMENT_DUE_REMINDER_HOURS: z.coerce.number().int().min(1).max(168).default(24),
  COMPLETION_SWEEP_SECONDS: z.coerce.number().int().min(0).default(30),
  QUIZ_SWEEP_SECONDS: z.coerce.number().int().min(0).default(60),
})

export type Config = z.infer<typeof schema> & {
  corsOrigins: string[]
  cognitoIssuer: string
  databaseCa?: string
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env)
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join(".") || "env"}: ${i.message}`)
    throw new Error(`Invalid configuration:\n${lines.join("\n")}`)
  }
  const c = parsed.data
  if (c.RAZORPAY_KEY_ID && !c.RAZORPAY_KEY_ID.startsWith("rzp_test_")) throw new Error("Only Razorpay test-mode keys are supported.")
  if (Boolean(c.RAZORPAY_KEY_ID) !== Boolean(c.RAZORPAY_KEY_SECRET)) throw new Error("Set both Razorpay test key ID and secret.")
  if (c.NODE_ENV === "production" && c.DEMO_MODE) throw new Error("DEMO_MODE is forbidden in production.")
  if (c.NODE_ENV === "production" && c.DATABASE_SSL !== "verify") throw new Error("Production requires certificate-verifying database TLS.")
  if (c.NODE_ENV === "production" && c.COGNITO_ENDPOINT) throw new Error("COGNITO_ENDPOINT is for the local emulator and is forbidden in production.")
  if (c.STORAGE_DRIVER === "s3" && !c.S3_BUCKET) throw new Error("Invalid configuration:\n  S3_BUCKET is required with STORAGE_DRIVER=s3")
  if (c.STORAGE_DRIVER === "local" && !c.UPLOAD_SIGNING_SECRET && c.NODE_ENV !== "test") {
    throw new Error("Invalid configuration:\n  UPLOAD_SIGNING_SECRET (16+ characters) is required with STORAGE_DRIVER=local")
  }
  const corsOrigins = c.CORS_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean)
  let databaseCa: string | undefined
  if (c.DATABASE_CA_CERT) databaseCa = c.DATABASE_CA_CERT.includes("BEGIN CERTIFICATE") ? c.DATABASE_CA_CERT : readFileSync(c.DATABASE_CA_CERT, "utf8")

  return {
    ...c,
    corsOrigins,
    cognitoIssuer: `${c.COGNITO_ENDPOINT?.replace(/\/$/, "") ?? `https://cognito-idp.${c.COGNITO_REGION}.amazonaws.com`}/${c.COGNITO_USER_POOL_ID}`,
    databaseCa,
  }
}
