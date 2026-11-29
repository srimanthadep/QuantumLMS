#!/usr/bin/env node
// Quantum LMS on AWS: one stack in one region.
//   <prefix>App   the network, the API on ECS Fargate, the uploads bucket, and the site on CloudFront.
// Sign-in is Clerk (hosted), so there is no auth stack: the API reads CLERK_SECRET_KEY from Secrets Manager and the site
// is built with the publishable key. `npm run deploy` builds the site, then deploys the stack. See README.md.
import { App, Tags } from "aws-cdk-lib"
import { AppStack } from "../lib/app-stack.js"

const app = new App()
const context = (key: string): string | undefined => {
  const v = app.node.tryGetContext(key)
  return v === undefined || v === null || v === "" ? undefined : String(v)
}

const prefix = context("prefix") ?? "QuantumLms"
const env = { account: process.env.CDK_DEFAULT_ACCOUNT, region: context("region") ?? "eu-north-1" }
Tags.of(app).add("app", "quantum-lms")

{
  const databaseSecretArn = context("databaseSecretArn") ?? process.env.DATABASE_SECRET_ARN
  if (!databaseSecretArn) {
    throw new Error("Set the database secret: -c databaseSecretArn=arn:aws:secretsmanager:... (see infra/README.md, step 2).")
  }
  const clerkSecretArn = context("clerkSecretArn") ?? process.env.CLERK_SECRET_ARN
  if (!clerkSecretArn) throw new Error("Set the Clerk secret: -c clerkSecretArn=arn:aws:secretsmanager:... (a secret holding CLERK_SECRET_KEY).")
  const tasks = Number(context("apiTasks") ?? "1")
  if (!Number.isInteger(tasks) || tasks < 1 || tasks > 2) throw new Error("apiTasks must be a whole number from 1 to 2 (15-connection pooler budget including rollout and worker).")
  new AppStack(app, `${prefix}App`, {
    env,
    description: "Quantum LMS: API on ECS Fargate behind CloudFront, uploads in S3, the web app in S3 + CloudFront",
    clerkSecretArn,
    databaseSecretArn,
    replayEnabled: context("replayEnabled") !== "false",
    zoomWebhookEnabled: context("zoomWebhook") === "true",
    zoomWebhookSecretArn: context("zoomWebhookSecretArn") ?? process.env.ZOOM_WEBHOOK_SECRET_ARN,
    paymentsSecretArn: context("paymentsSecretArn") ?? process.env.PAYMENTS_SECRET_ARN,
    paymentReservationMinutes: Number(context("paymentReservationMinutes") ?? "15"),
    scheduleSweepSeconds: Number(context("scheduleSweepSeconds") ?? "60"),
    paymentSweepSeconds: Number(context("paymentSweepSeconds") ?? "30"),
    paymentHttpTimeoutMs: Number(context("paymentHttpTimeoutMs") ?? "15000"),
    databaseCaCert: process.env.DATABASE_CA_CERT,
    apiTasks: tasks,
    mediaWorkerEnabled: context("mediaWorker") === "true",
    whisperModelRevision: process.env.WHISPER_MODEL_REVISION ?? "536b0662742c02347bc0e980a01041f333bce120",
    demoMode: (context("demoMode") ?? "false") === "true",
    campusTz: context("campusTz") ?? "Asia/Kolkata",
    cloudFrontPrefixListId: context("cloudFrontPrefixListId"),
  })
}
