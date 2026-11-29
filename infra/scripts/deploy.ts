// Deploys Quantum LMS to AWS:
//   1. the web app, built with the Clerk publishable key into frontend/dist-aws;
//   2. the App stack (network, API, uploads, site), which uploads that build.
//
// From infra/:
//   npm run deploy -- --secret-arn <DATABASE_URL secret ARN> --clerk-secret-arn <CLERK_SECRET_KEY secret ARN>
//     --clerk-publishable-key <pk_live_…> [--region eu-north-1] [--profile <aws profile>]
// Run it again after any change: unchanged stacks are skipped, and the web app and API image are rebuilt.
import { spawnSync } from "node:child_process"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import * as path from "node:path"

const args = process.argv.slice(2)
const option = (name: string) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? args[i + 1] : undefined
}
const secretArn = option("secret-arn") ?? process.env.DATABASE_SECRET_ARN
const region = option("region") ?? "eu-north-1"
const prefix = option("prefix") ?? "QuantumLms"
const profile = option("profile")
const clerkSecretArn = option("clerk-secret-arn") ?? process.env.CLERK_SECRET_ARN
const clerkPublishableKey = option("clerk-publishable-key") ?? process.env.VITE_CLERK_PUBLISHABLE_KEY
if (!clerkSecretArn?.startsWith("arn:aws:secretsmanager:") || !clerkPublishableKey?.startsWith("pk_")) {
  console.error("Pass the Clerk settings: --clerk-secret-arn arn:aws:secretsmanager:... (holds CLERK_SECRET_KEY) and --clerk-publishable-key pk_live_...")
  process.exit(1)
}
if (!secretArn || !secretArn.startsWith("arn:aws:secretsmanager:")) {
  console.error("Pass the ARN of the secret that holds DATABASE_URL: npm run deploy -- --secret-arn arn:aws:secretsmanager:... (see README.md).")
  process.exit(1)
}

const infra = path.resolve(__dirname, "..")
const frontend = path.resolve(infra, "..", "frontend")
// Relative to infra/ (the commands run there): Windows runs them through a shell, which would split a path with spaces.
const outputsFile = "outputs.json"
const common = ["-c", `region=${region}`, "-c", `prefix=${prefix}`, ...(profile ? ["--profile", profile] : [])]

function run(cmd: string, cmdArgs: string[], cwd: string) {
  console.log(`\n> ${cmd} ${cmdArgs.join(" ")}`)
  // npm and npx are .cmd scripts on Windows, which only start through a shell.
  const r = spawnSync(cmd, cmdArgs, { cwd, stdio: "inherit", shell: process.platform === "win32" })
  if (r.status !== 0) process.exit(r.status ?? 1)
}

// 1. The web app for AWS. This file outranks frontend/.env.local, which holds the development key.
writeFileSync(
  path.join(frontend, ".env.aws.local"),
  [
    "# Written by infra/scripts/deploy.ts for the AWS build (vite build --mode aws). Public values, not secrets.",
    `VITE_CLERK_PUBLISHABLE_KEY=${clerkPublishableKey}`,
    "VITE_API_URL=",
    "",
  ].join("\n"),
)
if (!existsSync(path.join(frontend, "node_modules"))) run("npm", ["install"], frontend)
run("npm", ["run", "build", "--", "--mode", "aws", "--outDir", "dist-aws"], frontend)

// 2. Everything else. Docker must be running: CDK builds the API image from backend/Dockerfile.
run("npx", ["cdk", "deploy", `${prefix}App`, "-c", `databaseSecretArn=${secretArn}`, "-c", `clerkSecretArn=${clerkSecretArn}`, ...common, "--outputs-file", outputsFile], infra)
const app = JSON.parse(readFileSync(path.join(infra, outputsFile), "utf8"))[`${prefix}App`] as { SiteUrl?: string } | undefined
console.log(`\nDeployed. The site: ${app?.SiteUrl ?? "(see the SiteUrl output)"}`)
console.log("Add the site's domain to your Clerk production instance (Clerk Dashboard > Domains) so sign-in works there.")
