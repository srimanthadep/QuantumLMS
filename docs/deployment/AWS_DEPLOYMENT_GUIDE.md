# Quantum LMS on AWS: Complete Deployment Guide

Audience: the engineer who deploys and runs Quantum LMS. Written as an operations runbook: every step has a command and a way to check that it worked.

Scope: the whole product, from the GitLab repository to a running production system on AWS: the web app, the API, the database, sign-in (Clerk), file uploads, **video encoding**, **audio extraction**, **text extraction (speech-to-text transcripts and chapters)**, **PowerPoint-to-slides conversion**, **AI features**, and **QuantumLive live classes on LiveKit**.

---

## 0. Read this first

### What was verified and what was not

| Checked here | How |
| --- | --- |
| The repository's existing CDK app (`infra/`) and what it provisions | Read the code |
| The additions in `aws-livekit-and-extras.patch` (LiveKit host, Gemini and LiveKit secrets, custom domain, LibreOffice option, larger worker) | The patch applies cleanly to `main`, the CDK app type-checks, and `cdk synth` produced both CloudFormation templates with placeholder ARNs. I read the rendered boot script and security-group ports |
| LiveKit and Caddy settings | Taken from LiveKit's own self-hosting documentation (config reference, ports table, VM deployment page) |

| **Not** checked here | What it means for you |
| --- | --- |
| A real deployment into an AWS account | No AWS account was used. Expect to fix small things on the first run. Section 15 lists the likely ones |
| Docker image builds | Docker is not installed on the machine this guide was written on. `backend/Dockerfile` and `Dockerfile.worker` are the project's own, but the new `WITH_LIBREOFFICE` option (Alpine packages) has not been built |
| LiveKit and Caddy running on EC2 | Config follows the documentation but has not been started. Section 9.5 tells you how to test it before real classes |

### Why a patch is needed

The project's CDK app already deploys the API, the uploads bucket, the site on CloudFront and (optionally) the media worker. It does **not** deploy a LiveKit server, and it gives neither the API nor the worker the settings for LiveKit or Gemini. Without those, live classes and AI features answer "not set up". The patch adds them. It is a separate file so nothing in your repository changes until you apply it.

### Decisions to make before you start

| Decision | Recommendation |
| --- | --- |
| **Region** | Students are in India (`CAMPUS_TZ=Asia/Kolkata`): use **`ap-south-1` (Mumbai)** for LiveKit, which is the most delay-sensitive part. The API should sit in the same region as the database. The repository defaults to `eu-north-1` because the Supabase project is there; if you keep Supabase in Stockholm, every query from Mumbai pays about 140 ms. Either keep API and database together in Stockholm, or move the database to Mumbai (RDS, section 4) |
| **Domain** | Required for QuantumLive: browsers on an HTTPS site refuse an insecure `ws://` connection, so LiveKit needs a certificate and therefore a DNS name. You need one domain you control, for example `learn.example.com` (site) and `live.example.com` (live classes) |
| **Database** | Supabase (what the project is built and tested on) or Amazon RDS for PostgreSQL 15+ (section 4) |
| **Sign-in** | Clerk **production** instance (`pk_live_`/`sk_live_`). The development keys in `backend/.env` must not be used |
| **AI** | A Google Gemini API key, kept in Secrets Manager. Optional: without it the AI features are switched off and covers fall back to a plain frame |

---

## 1. Architecture

```
                        Internet
                           |
        +------------------+--------------------+
        |                                       |
   learn.example.com                      live.example.com
   CloudFront (HTTPS)                     Elastic IP -> EC2 (Ubuntu 24.04)
        |                                   Caddy :80/:443 (TLS) -> LiveKit :7880
   +----+-----------------+                 LiveKit media: UDP 50000-60000,
   |                      |                 TCP 7881, TURN UDP 3478 / TLS 5349
 S3 "Site"        /api/* via VPC origin              |
 (web app)                |                          | webhook: who joined/left
                          v                          | https://learn.example.com/api/quantumlive/webhook
              Internal ALB (private)  <--------------+ (through CloudFront)
                          |
        +-----------------+------------------+
        |                                    |
  ECS Fargate "Api"                   ECS Fargate "MediaWorker"
  Fastify API :4000                   ffmpeg + faster-whisper (Python)
  (+ LibreOffice optional)            one job at a time
        |      \                              |
        |       \__ presigned URLs            |  reads/writes video files
        |                                     |
        v                                     v
   PostgreSQL (Supabase or RDS)        S3 "Uploads" (private)
                          ^
                          |  Secrets Manager: DATABASE_URL, CLERK_SECRET_KEY,
                             LIVEKIT keys, GEMINI_API_KEY
   Clerk (hosted sign-in)   and   Google Gemini (AI)   are called over HTTPS from the API and worker
```

How the main flows work:

- **Browsing and the API.** The browser only talks to CloudFront. `/api/*` goes to a private load balancer through a CloudFront VPC origin; the load balancer has no public address.
- **Uploads.** The browser uploads straight to the private S3 bucket with a presigned link (files up to 5 GB, the limit the API enforces). The API never carries large files.
- **Video encoding, audio extraction, transcripts.** After an upload the API records a job in the database. The **media worker** polls the database, claims the job, streams the file from S3 to local disk and then:
  1. probes it with `ffprobe` (container, duration, audio track),
  2. **extracts the audio** with `ffmpeg` as a 16 kHz mono WAV,
  3. runs **speech-to-text** (faster-whisper "small" model, on CPU, `int8`) to produce timed transcript segments, which become captions, searchable **text** and chapters,
  4. **encodes** the playable variants (`ffmpeg`, H.264/AAC, `+faststart`; web-ready sources are copied instead of re-encoded),
  5. picks the best frame for the **cover image** (and, when Gemini is configured, lets the AI choose and edit it),
  6. writes everything back and marks the job done.
  The Whisper model is baked into the worker image at build time (a pinned revision), so the worker needs no model download at runtime.
- **Slides.** PowerPoint files are converted to PDF by LibreOffice inside the API container (optional switch, section 10.5).
- **Live classes (QuantumLive).** The API checks that a person may join, then signs a short-lived room pass; the browser connects directly to LiveKit with it. LiveKit reports joins and leaves to the API's webhook (verified attendance). Recording is made in the host's browser and uploaded through the same pipeline as other videos.

---

## 2. What you need

### On your computer

| Tool | Version | Used for |
| --- | --- | --- |
| Git | any recent | clone from GitLab |
| Node.js | 22 or newer | build the web app, run CDK |
| Docker (Desktop or Engine), **running** | recent | CDK builds the API and worker images and pushes them to ECR |
| AWS CLI | v2 | create secrets, check status |
| An AWS account | | with an administrator-level user for the first deploy |

Docker builds `linux/amd64` images (the CDK app pins this). On an Apple-silicon or ARM Windows machine, builds run under emulation and are slow; consider a CI runner (section 14) or an x86 build host.

### Accounts and keys

| Item | Where from |
| --- | --- |
| Clerk production instance | clerk.com, publishable key (`pk_live_…`) and secret key (`sk_live_…`) |
| Gemini API key | aistudio.google.com/apikey (billing enabled for production volume) |
| A domain and access to its DNS | your registrar or Route 53 |
| GitLab access | your account, or a read-only deploy token (never write tokens into files or commit them) |

> **Never** put a secret in this repository, in a chat, in a ticket or in a screenshot. If a key has ever been pasted anywhere shared (for example into a chat), treat it as leaked and rotate it before production use. The Gemini key used during development was shared in chat: create a new one for AWS.

---

## 3. Get the code from GitLab

```bash
git clone https://gitlab.quantumschool.ai/anii678/quantumonlinelms.git
cd quantumonlinelms
git checkout main            # deploy from main once the Clerk branch has been merged
```

The sign-in migration to Clerk lives on branch `feat/clerk-auth`. **Merge its merge request into `main` first**, because the AWS app is built for Clerk, not for the old Cognito sign-in.

Apply the AWS additions (this guide's patch), review them, and commit them on a branch:

```bash
git checkout -b chore/aws-deploy
git apply docs/deployment/aws-livekit-and-extras.patch
git diff --stat              # 4 files: backend/Dockerfile, infra/bin/app.ts, infra/lib/app-stack.ts, infra/lib/livekit-stack.ts
cd infra && npm install && npx tsc --noEmit && cd ..
```

What the patch adds, in one table:

| Change | Why |
| --- | --- |
| `infra/lib/livekit-stack.ts` (new) | An EC2 host with Elastic IP running LiveKit and Caddy (TLS), security group, no SSH |
| `infra/lib/app-stack.ts` | `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` and `GEMINI_API_KEY` for the API; `GEMINI_API_KEY` for the worker; custom domain and certificate for CloudFront; extra upload-bucket CORS origin; `CLERK_AUTHORIZED_PARTIES`; optional LibreOffice; worker size raised from 2 vCPU / 4 GB to **4 vCPU / 8 GB** with 50 GB scratch disk |
| `infra/bin/app.ts` | Reads the new settings and creates the LiveKit stack when `liveKitDomain` is set |
| `backend/Dockerfile` | Build argument `WITH_LIBREOFFICE` (off by default) |

---

## 4. The database

The API applies its own migrations every time a container starts, so you only need an empty PostgreSQL 15+ database and its connection string.

### Option A: Supabase (the tested path)

1. Create (or reuse) a Supabase project in the region that matches your API region.
2. Take the **session pooler** connection string (port 5432): `postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres`.
3. Connection budget: the smallest Supabase compute allows **15** pooler clients in total. The stack uses 3 per API task and 2 for the media worker, and during a deployment old and new tasks overlap. Keep `apiTasks` at 1 or 2, and do not run a local dev server against production at the same time. Larger Supabase compute raises the limit.
4. Use `DATABASE_SSL=verify` (the stack's default). If verification fails, download Supabase's CA certificate and pass its text as the environment variable `DATABASE_CA_CERT` when you deploy (the CDK app reads it).

### Option B: Amazon RDS for PostgreSQL

This is not provisioned by the repository's CDK app; create it yourself and keep the API and database in one region.

1. RDS PostgreSQL 16, Multi-AZ for production, storage encrypted, automated backups on (7 days or more), deletion protection on, **not** publicly accessible.
2. Put it in the **private** subnets of the VPC the stack creates (or a VPC you peer to it) and allow inbound TCP 5432 only from the API and worker task security groups.
3. Create a database and user for the app. The connection string is `postgresql://<user>:<password>@<endpoint>:5432/<db>`.
4. Verify the certificate: download the AWS RDS global CA bundle (PEM) and pass it as `DATABASE_CA_CERT` at deploy time, keeping `DATABASE_SSL=verify`.
5. RDS has no 15-client pooler limit, so you may raise `apiTasks`. `DATABASE_POOL_MAX` stays 3 per API task unless you change the stack.

### Do not seed production

`npm run db:seed` is a **demo** seeder: it refuses to run unless `NODE_ENV=development` and `DEMO_MODE=true`, and the content it writes is sample data. Production starts empty: the API creates the schema on first start, and your administrators create real courses, batches and teachers in the app. (`infra/README.md` still says to seed once; that line is out of date for production.)

---

## 5. Sign-in: Clerk production

1. In the Clerk Dashboard create (or promote to) a **Production instance** for the application and note the `pk_live_…` and `sk_live_…` keys.
2. **Domains:** add your site's domain, for example `learn.example.com`, and complete the DNS records Clerk shows (Clerk needs several CNAMEs on your domain).
3. **Session token claim (required):** Dashboard, Sessions, Customize session token:
   ```json
   { "role": "{{user.public_metadata.role}}" }
   ```
   The API reads each person's role from this claim.
4. **Create the first administrator.** Roles live in a user's public metadata and are set only by the API or by you. Sign up once on the live site, then in Clerk Dashboard, Users, that user, Metadata, **Public**:
   ```json
   { "role": "Super Admin" }
   ```
   Sign out and in again. From then on, teachers are invited from the app's admin screens (Clerk invitations that carry the role).
5. Never use `sk_live_…` in the browser. Only the publishable key goes into the web build.

---

## 6. AWS account, CLI and secrets

### 6.1 Account hygiene (do this once)

- Turn on MFA for the root user and do not use root for deployments.
- Use IAM Identity Center (SSO) for yourself: `aws configure sso`, then `aws sso login --profile quantum` and set `AWS_PROFILE=quantum`.
- Create an AWS Budget with an email alert (for example at 80% of what you expect to spend). LiveKit data transfer is the one cost that can surprise you (section 13).
- Enable CloudTrail for the account.

### 6.2 Bootstrap CDK (once per account and region)

CDK needs a bootstrap stack in **every region you deploy to**. (The site's certificate is created by hand in section 7, so `us-east-1` needs no bootstrap.)

```bash
export AWS_PROFILE=quantum
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
cd infra
npx cdk bootstrap aws://$ACCOUNT/ap-south-1        # the app region
# if the LiveKit host is in a different region, bootstrap that one as well
```

### 6.3 Create the secrets

Use files outside the repository so values never land in shell history, then delete them. The commands below are for Linux/macOS or Git Bash; in PowerShell write the files with `Set-Content` into a temp folder, use `file://C:/temp/name.txt` paths, and delete them with `Remove-Item`.

```bash
REGION=ap-south-1

# 1. Database URL (session pooler or RDS string)
aws secretsmanager create-secret --region $REGION --name quantum-lms/database-url --secret-string file:///tmp/db-url.txt

# 2. Clerk secret key (value is just the sk_live_ string)
aws secretsmanager create-secret --region $REGION --name quantum-lms/clerk-secret-key --secret-string file:///tmp/clerk-sk.txt

# 3. Gemini key (value is just the key)
aws secretsmanager create-secret --region $REGION --name quantum-lms/gemini-api-key --secret-string file:///tmp/gemini.txt

# 4. LiveKit key pair, generated on the spot (the secret must be 32+ characters)
LK_KEY="API$(openssl rand -hex 6)"
LK_SECRET="$(openssl rand -base64 48 | tr -d '/+=' | cut -c1-48)"
printf '{"LIVEKIT_API_KEY":"%s","LIVEKIT_API_SECRET":"%s"}' "$LK_KEY" "$LK_SECRET" > /tmp/livekit.json
aws secretsmanager create-secret --region $REGION --name quantum-lms/livekit --secret-string file:///tmp/livekit.json
shred -u /tmp/*.json /tmp/*.txt 2>/dev/null || rm -f /tmp/livekit.json /tmp/db-url.txt /tmp/clerk-sk.txt /tmp/gemini.txt
unset LK_KEY LK_SECRET
```

Each command prints an `ARN`. Write all four down; you need them next. The LiveKit secret **must** be JSON with exactly those two names because the CDK app reads them by name.

---

## 7. Domain and certificate for the site

1. In the **AWS Certificate Manager in `us-east-1`** (CloudFront only accepts certificates from there) request a public certificate for `learn.example.com`, validation method DNS.
2. Create the CNAME record ACM shows, in your DNS, and wait until the certificate status is **Issued**. Note its ARN.
3. After the first deployment (section 8) you will point `learn.example.com` at the CloudFront domain printed as `CloudFrontDomain`.

---

## 8. Deploy the application stack

### 8.1 Settings

Add the non-secret settings to the `context` block of `infra/cdk.json` (ARNs and domain names are identifiers, not secrets). Replace every value:

```json
"mediaWorker": "true",
"libreOffice": "true",
"campusTz": "Asia/Kolkata",
"apiTasks": "1",
"siteDomain": "learn.example.com",
"certificateArn": "arn:aws:acm:us-east-1:<account>:certificate/<id>",
"clerkAuthorizedParties": "https://learn.example.com",
"geminiSecretArn": "arn:aws:secretsmanager:ap-south-1:<account>:secret:quantum-lms/gemini-api-key-XXXXXX",
"liveKitDomain": "live.example.com",
"liveKitSecretArn": "arn:aws:secretsmanager:ap-south-1:<account>:secret:quantum-lms/livekit-XXXXXX",
"liveKitWebhookBase": "https://learn.example.com",
"liveKitRegion": "ap-south-1"
```

| Setting | Meaning |
| --- | --- |
| `mediaWorker` | `"true"` starts the encoding / transcription worker. **Without it uploaded videos wait in the queue forever** (the symptom you saw locally) |
| `libreOffice` | `"true"` installs LibreOffice in the API image and raises the API to 2 GB. Needed only for PowerPoint uploads |
| `clerkAuthorizedParties` | The site's https origin. If left empty the API skips the authorized-party check; setting it is stricter and recommended |
| `liveKitDomain` | Creates the LiveKit stack and gives the API `wss://<domain>` |
| `liveKitWebhookBase` | Where LiveKit reports joins and leaves. It must be reachable from the internet |
| `apiCpu`, `apiMemoryMiB`, `workerCpu`, `workerMemoryMiB` | Optional sizes. Valid Fargate pairs apply (for example 4096 CPU with 8192 to 30720 MiB) |
| `demoMode` | Leave at the default `"false"` |

### 8.2 Deploy

The repository's own script builds the web app with the Clerk publishable key and deploys the stack:

```bash
cd infra
npm run deploy -- \
  --region ap-south-1 --profile quantum \
  --secret-arn arn:aws:secretsmanager:ap-south-1:<account>:secret:quantum-lms/database-url-XXXXXX \
  --clerk-secret-arn arn:aws:secretsmanager:ap-south-1:<account>:secret:quantum-lms/clerk-secret-key-XXXXXX \
  --clerk-publishable-key pk_live_xxxxxxxx
```

The first run takes about 20 to 30 minutes (CloudFront, image builds, image pushes). It prints `SiteUrl`, and the outputs include `CloudFrontDomain`, `UploadsBucket`, `ApiLogGroup`, `ApiCluster` and `ApiService`.

> The script only deploys the `QuantumLmsApp` stack. The LiveKit stack is deployed in section 9.

### 8.3 DNS for the site

In your DNS add: `learn.example.com` CNAME to the `CloudFrontDomain` output (for example `d1234abcd.cloudfront.net`). If your DNS is Route 53, use an alias A and AAAA record to the distribution instead.

### 8.4 First checks

```bash
curl -s https://learn.example.com/api/health        # {"ok":true,"time":"..."}
aws logs tail <ApiLogGroup output> --follow          # see the migrations run and the server start
```

Open `https://learn.example.com`, sign in with the Super Admin you created in section 5. If sign-in fails, jump to section 15.

---

## 9. Deploy QuantumLive (LiveKit)

### 9.1 What gets created

`QuantumLmsLiveKit` (its own stack, in `liveKitRegion`): a small VPC with one public subnet, one security group, an Ubuntu 24.04 `c6i.large` instance with an encrypted 30 GB disk, an Elastic IP, and an IAM role that can only read the LiveKit secret and use Session Manager. There is no SSH port and no key pair. At first boot the instance installs Docker, reads the LiveKit key pair from Secrets Manager, writes the LiveKit and Caddy configuration under `/opt/livekit`, and starts both containers.

Security group (inbound):

| Port | Protocol | Purpose |
| --- | --- | --- |
| 80 | TCP | Let's Encrypt certificate issuance |
| 443 | TCP | Signalling over TLS (`wss://live.example.com`) |
| 7881 | TCP | WebRTC over TCP (fallback) |
| 50000-60000 | UDP | WebRTC media |
| 3478 | UDP | TURN over UDP (relay for difficult networks) |
| 5349 | TCP | TURN over TLS (relay for networks that block UDP) |

Port 7880 (LiveKit's own signalling port) is deliberately not open: only Caddy on the same host reaches it.

### 9.2 Deploy and connect the domain

```bash
cd infra
npx cdk deploy QuantumLmsLiveKit --profile quantum
```

Copy the `ElasticIp` output. In your DNS add an **A record: `live.example.com` to that IP**. The certificate can only be issued once this record is live, so do it immediately.

### 9.3 Watch it come up (about 3 minutes after DNS resolves)

```bash
aws ssm start-session --target <InstanceId output> --region ap-south-1   # needs the Session Manager plugin installed on your computer
sudo -i
cd /opt/livekit
docker compose ps                       # livekit and caddy should both be "running"
docker compose logs caddy | tail -20    # look for "certificate obtained successfully"
docker compose logs livekit | tail -20  # look for "starting LiveKit server"
```

At first start LiveKit may restart a few times until Caddy has obtained the certificate (LiveKit's TURN-over-TLS needs the certificate file). That is expected and stops by itself.

Check from outside:

```bash
curl -s https://live.example.com/      # prints: OK
```

### 9.4 Point the API at it

It is already pointed: the API receives `LIVEKIT_URL=wss://live.example.com` and the key pair from the secret in the application stack. If you added `liveKitDomain` after the first application deploy, run `npm run deploy` again so the API tasks pick it up.

### 9.5 Test a real class (do this before real students)

1. Sign in as a teacher, schedule a class with provider **QuantumLive**, start it.
2. Join from a second device on a **different network** (phone on mobile data), as a student of that batch.
3. Check: video and sound both ways, chat, raise hand, host mute/remove, "End for all".
4. After the class, in the admin or teacher views check that **attendance shows time spent** (this proves the webhook works). If it stays empty, see section 15.
5. Record the class as the host, end it, and watch the recording appear in the encoding queue (section 10).

### 9.6 Limits you should know about

- **One server, no redundancy.** If the instance fails, live classes stop until it is replaced. For a school this is usually acceptable; replacing it takes about 5 minutes (`cdk deploy` again; the Elastic IP is kept).
- **Networks that only allow port 443.** Some corporate and campus firewalls block everything except TCP 443. Media then falls back to TCP 7881 or TURN on 5349; if those are blocked too, learners cannot connect. The fix is LiveKit's official layer-4 setup, which serves TURN on 443 and needs a second domain and IP (see LiveKit's "Deploy to a VM" guide and its `livekit/generate` tool). Test from your students' real networks.
- **Certificate renewal.** Caddy renews automatically. LiveKit reads the TURN certificate at start, so the host restarts the LiveKit container every Sunday at 21:00 UTC (02:30 IST Monday), which would end a class running at that moment. Change the cron line in `/etc/cron.d/livekit-cert-reload` if that is inconvenient.
- **Scale.** `c6i.large` (2 vCPU) suits a few classes with tens of viewers. LiveKit is limited by CPU and bandwidth; for bigger classes choose a larger compute-optimized type with `-c liveKitInstanceType=c6i.2xlarge`, and load-test first. Beyond a single host you need LiveKit's multi-node setup with Redis, which this stack does not do.
- **Upgrading LiveKit.** Change `liveKitVersion` (default `v1.13.11`, the release current when this was written) and run `cdk deploy QuantumLmsLiveKit`. Because the boot script runs once, for an in-place upgrade on a running host edit the image tag in `/opt/livekit/docker-compose.yaml` and run `docker compose pull && docker compose up -d`.

---

## 10. Video encoding, audio extraction, text extraction

All of this runs in the **media worker** (`QuantumLmsApp` creates it when `mediaWorker` is `"true"`).

### 10.1 What the worker needs (and what the stack gives it)

| Need | Provided by |
| --- | --- |
| ffmpeg and ffprobe | the worker image (`mwader/static-ffmpeg`, pinned) |
| Python and faster-whisper | the worker image (`worker/requirements.txt`, pinned versions) |
| The Whisper model | baked into the image at build time (`Systran/faster-whisper-small`, pinned commit `WHISPER_MODEL_REVISION`) |
| CPU and memory | 4 vCPU and 8 GB (this patch; the repository default of 2 vCPU / 4 GB works but is slow) |
| Scratch disk | 50 GB ephemeral storage. Jobs refuse to start with less than `MEDIA_TEMP_BUDGET_BYTES` (16 GiB) free |
| Database and bucket access | `DATABASE_URL` secret; S3 read/write granted to the task role |
| Cover-image AI (optional) | `GEMINI_API_KEY` |

Limits set by the stack (change in `infra/lib/app-stack.ts`): upload up to 5 GiB, duration up to 8 hours, job timeout 6 hours, a lease the worker renews every 40 seconds (a crashed worker's job is picked up again by the next claim).

### 10.2 What it produces

For each uploaded video: playable MP4 variants, the extracted audio (used internally for transcription), a **timed transcript** (the "text extraction": segments with start and end times, used for captions, search and chapters), chapters (a new one at least every 5 minutes), a poster frame and the course cover candidate. QuantumLive recordings (browser WebM with no duration) are repaired by a fast stream-copy first.

### 10.3 Test it

1. Sign in as a teacher or admin and upload a short (2 to 3 minute) video with speech to a video lesson.
2. Watch the worker: `aws logs tail <worker log group> --follow` (the log group for the worker is created by CDK; find it under CloudWatch, Log groups, name contains `MediaWorker`).
3. The asset moves from queued to processing (a progress percentage) to ready. Check captions, chapters and the cover in the lesson.
4. If a job stays "queued": the worker is not running (check ECS, cluster, service `MediaWorker`, desired count 1, running 1). If it fails: the error is in the log line `media_job_failed`.

### 10.4 Capacity and cost notes

- **One job at a time per worker.** The stack runs one worker. Transcription runs on CPU, so a long lecture takes a significant fraction of its own length. Measure with a real 10-minute lecture and then size: raise `workerCpu` (up to 16 vCPU) first.
- **More parallel jobs:** raise `desiredCount` of the `MediaWorker` service in `app-stack.ts`. Each worker uses 2 database connections: re-check the connection budget (section 4).
- **Cost trick:** jobs are retry-safe, so the worker can run on Fargate Spot (a `capacityProviderStrategies` entry on the service). Test failure handling first.

### 10.5 PowerPoint to slides

Set `libreOffice` to `"true"` and redeploy. Upload a `.pptx` slide lesson: it should convert to a PDF slideshow. If it answers "converter_missing", the API image was built without LibreOffice. Conversions run one at a time in the API container (hence 2 GB). If the Alpine package names ever change, the build fails visibly at the `apk add` line in `backend/Dockerfile`.

### 10.6 AI features

With `geminiSecretArn` set the API and worker get `GEMINI_API_KEY`: the Clover assistant, coding hints, feedback and reply drafts, and AI cover selection and editing work. Without it those features report "not configured" and the system carries on. Watch Gemini quota and billing.

---

## 11. Acceptance checklist (run top to bottom after deploying)

| # | Check | Pass when |
| --- | --- | --- |
| 1 | `https://learn.example.com/api/health` | `{"ok":true,…}` |
| 2 | Sign-in with a real account | Lands on the right portal for its role |
| 3 | Role guard | A student opening `/teacher` is sent back to `/student` |
| 4 | Upload a PDF or image (presigned upload) | Upload completes, file opens |
| 5 | Upload a video | Progress reaches 100%, plays, has captions and chapters |
| 6 | Cover image | A frame from the video, not a placeholder |
| 7 | Upload a `.pptx` | Becomes a slideshow (if LibreOffice is on) |
| 8 | AI hint or Clover reply | Answers (if Gemini is set) |
| 9 | QuantumLive class, two networks | Audio, video, chat, moderation work |
| 10 | Attendance after the class | Shows minutes in class |
| 11 | Class recording | Appears in the queue, encodes, plays |
| 12 | WebSocket features (live notifications) | Update without refreshing |
| 13 | CloudWatch logs | No repeating errors in API, worker or LiveKit |

---

## 12. Operating it

### Updating

Merge to `main`, pull, and run the same `npm run deploy -- …` command. CloudFormation skips unchanged stacks; the site is rebuilt; the API rolls task by task with a circuit breaker that rolls back an unhealthy release. Database migrations run automatically when a new API task starts. **Always take a database backup (or confirm one exists) before releasing a migration.**

### Rolling back

- A release that never becomes healthy is rolled back automatically.
- A bad but healthy release: check out the previous good commit and deploy again.
- Migrations are forward-only. Restore from backup if a migration itself must be undone.

### Logs

| What | Where |
| --- | --- |
| API | CloudWatch log group `ApiLogGroup` (kept one month) |
| Media worker | CloudWatch log group created for the `media-worker` stream |
| LiveKit and Caddy | on the host: `docker compose logs` in `/opt/livekit` (use Session Manager) |

### Alarms to create (CloudWatch)

- ALB target group: `UnHealthyHostCount` above 0 for 5 minutes, and `HTTPCode_Target_5XX_Count` spike.
- ECS: API service CPU above 80% for 10 minutes; worker task stops.
- EC2 (LiveKit): `StatusCheckFailed` above 0, CPU above 80%, network out.
- Billing: the budget from section 6.1.

### Backups

- **Database:** Supabase backups (paid plans) or RDS automated backups, and test a restore once.
- **Uploads bucket:** it is **retained** when the stack is deleted. Turn on S3 versioning if you need undo for deleted files.
- **Secrets:** stored in Secrets Manager; keep an offline note of where each came from.

### Secret rotation

Change a secret with `aws secretsmanager put-secret-value`, then restart consumers: `aws ecs update-service --cluster <ApiCluster> --service <ApiService> --force-new-deployment`. The LiveKit host reads the key pair **only at first boot**. To rotate it: update the secret, restart the API (above), then on the host (Session Manager) edit the key and secret in `/opt/livekit/livekit.yaml` (the `keys:` and `webhook: api_key:` lines) and run `docker compose restart livekit`. Do both within a few minutes: until they match, new class joins fail.

### Security hardening worth doing early

- Put AWS WAF on the CloudFront distribution (managed rule groups plus a rate rule).
- Keep the uploads bucket private (it is) and the ALB internal (it is).
- Restrict who can run `cdk deploy`.
- Review IAM: the task roles can only touch the uploads bucket and their own secrets.

---

## 13. What it costs (estimates, check the AWS Pricing Calculator)

Order-of-magnitude monthly figures, always-on, USD, one region. Prices change and vary by region.

| Item | Approx. | Note |
| --- | --- | --- |
| NAT gateway | 35 to 45 | plus data processing; the stack uses one |
| Application Load Balancer | 20 to 25 | internal |
| API Fargate (0.5 vCPU, 1 GB; 2 GB with LibreOffice) | 15 to 30 | per task |
| Media worker Fargate (4 vCPU, 8 GB), always on | 150 to 190 | idle most of the time; Spot or scheduled scale-to-zero can cut it a lot |
| LiveKit `c6i.large` + Elastic IP + 30 GB disk | 70 to 85 | |
| CloudFront, S3, Secrets Manager, logs | small at school scale | storage grows with videos |
| Database | Supabase plan, or RDS (a `db.t4g.medium` Multi-AZ is roughly 100) | |
| **LiveKit internet data transfer** | **the one to watch** | AWS charges roughly 9 US cents per GB leaving the instance. A class with 100 viewers at about 1.5 Mbps each sends about 65 GB per hour, around 6 USD per class-hour |

Budget alerts (section 6.1) are not optional.

---

## 14. Optional: deploy from GitLab CI

A pipeline removes the need for local Docker and for long-lived AWS keys. Sketch (untested; adapt to your GitLab):

```yaml
deploy:
  stage: deploy
  image: node:22
  services: [docker:dind]
  rules: [{ if: '$CI_COMMIT_BRANCH == "main"' }]
  id_tokens:
    AWS_TOKEN: { aud: sts.amazonaws.com }
  script:
    - apt-get update && apt-get install -y awscli
    - export $(aws sts assume-role-with-web-identity --role-arn "$AWS_ROLE_ARN" --role-session-name gitlab --web-identity-token "$AWS_TOKEN" --duration-seconds 3600 --query 'Credentials.[join(`=`,[`AWS_ACCESS_KEY_ID`,AccessKeyId]),join(`=`,[`AWS_SECRET_ACCESS_KEY`,SecretAccessKey]),join(`=`,[`AWS_SESSION_TOKEN`,SessionToken])]' --output text)
    - cd infra && npm ci
    - npm run deploy -- --region ap-south-1 --secret-arn "$DB_SECRET_ARN" --clerk-secret-arn "$CLERK_SECRET_ARN" --clerk-publishable-key "$CLERK_PK"
```

It needs an IAM OIDC identity provider for your GitLab host (`gitlab.quantumschool.ai`) and a role trusted only for this project and branch. Store ARNs and the publishable key as CI variables; never store secret keys there.

---

## 15. Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| `cdk bootstrap` or deploy says "no credentials" | CLI not signed in | `aws sso login --profile quantum`, `export AWS_PROFILE=quantum` |
| Deploy fails building the image | Docker not running, or not enough disk | Start Docker; `docker system prune` |
| API tasks keep restarting | The database is unreachable or the URL is wrong; a migration failed | `aws logs tail <ApiLogGroup>`. Check the secret value, `DATABASE_SSL`, and (RDS) the security group |
| "too many clients" or connection errors | Supabase's 15-client limit | Lower `apiTasks`, stop local dev servers pointing at production, or use bigger compute/RDS |
| Page loads but every API call is 401 | Clerk keys or authorized party mismatch; session token claim missing | Production keys on both sides; `clerkAuthorizedParties` equals the exact https origin; the role claim from section 5 |
| Sign-in works but the role is wrong (always Student) | Role not in the token | Add the session token claim; set public metadata; sign out and in |
| Sign-in page cannot load Clerk | The Clerk production domain is not set up | Complete Clerk's DNS records for your domain |
| Uploaded video stays "queued" | No worker | `mediaWorker` must be `"true"`; ECS `MediaWorker` service must be running |
| Video job fails with "Insufficient temporary storage" | Scratch disk too small | The worker needs 16 GiB free; the patch gives 50 GB |
| Transcription very slow or the task is killed | Too little CPU or memory | Raise `workerCpu` and `workerMemoryMiB` |
| Upload from the browser fails (CORS) | Site origin not allowed on the bucket | Use the site domain you configured as `siteDomain`; redeploy |
| QuantumLive says "isn't set up on this server" | `LIVEKIT_*` missing in the API | `liveKitDomain` and `liveKitSecretArn` set, then redeploy the app stack |
| Class page shows connection error | DNS or certificate not ready; port blocked | `curl https://live.example.com/` must print `OK`; check the security group; test from another network |
| Audio/video fails on some networks only | UDP blocked and TURN unreachable | Section 9.6. Test TURN with LiveKit's connection tester |
| Attendance stays empty | The webhook cannot reach the API or the signature fails | `docker compose logs livekit` for webhook errors; `liveKitWebhookBase` must be the public site URL; the key in the LiveKit host and in the API must be the same secret |
| `db:seed` refuses to run | It is demo-only by design | Do not seed production (section 4) |
| PowerPoint upload "converter_missing" | LibreOffice not in image | `libreOffice` `"true"`, redeploy; API memory 2 GB |
| AI features silent | No Gemini key or quota exhausted | `geminiSecretArn`; check the Gemini console |
| CloudFront shows an old site | Cache | The deploy invalidates `/*`; hard refresh |
| Cannot reach the new domain | DNS not pointed | CNAME to `CloudFrontDomain`; allow DNS to propagate |

Useful commands:

```bash
aws ecs list-services --cluster <ApiCluster>
aws ecs describe-services --cluster <ApiCluster> --services <ApiService> --query 'services[0].events[:5]'
aws logs tail <ApiLogGroup> --since 30m --follow
aws ssm start-session --target <LiveKit InstanceId>
```

---

## 16. Removing everything

```bash
cd infra
npx cdk destroy QuantumLmsLiveKit
npx cdk destroy QuantumLmsApp -c databaseSecretArn=<ARN> -c clerkSecretArn=<ARN>
```

The uploads bucket is kept by design (it holds every video and file); empty and delete it yourself if you mean to. The database, Clerk accounts, secrets and certificate are not touched. Delete the secrets (`aws secretsmanager delete-secret`) and the ACM certificate separately.

---

## Appendix A: Environment reference

Set by the stack (you do not set these by hand in AWS):

| Variable | Where | Value |
| --- | --- | --- |
| `NODE_ENV`, `PORT` | API | `production`, `4000` |
| `DATABASE_URL` | API, worker | from Secrets Manager |
| `DATABASE_SSL` | API, worker | `verify` (with `DATABASE_CA_CERT` when you pass one) |
| `DATABASE_POOL_MAX` | API, worker | `3`, `2` |
| `CLERK_SECRET_KEY` | API | from Secrets Manager |
| `CLERK_AUTHORIZED_PARTIES` | API | `clerkAuthorizedParties` setting |
| `STORAGE_DRIVER`, `S3_BUCKET`, `S3_REGION` | API, worker | `s3` and the uploads bucket |
| `TRUST_PROXY_HOPS` | API | `2` (CloudFront then the load balancer) |
| `CORS_ORIGINS` | API | empty (site and API share one origin) |
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | API | `wss://<liveKitDomain>`, from the LiveKit secret |
| `GEMINI_API_KEY` | API, worker | from Secrets Manager |
| `LIBREOFFICE_PATH` | API | `/usr/bin/soffice` when `libreOffice` is true |
| `MEDIA_*`, `WHISPER_*` | worker | upload, duration, scratch and timeout limits; model path `/opt/models/whisper-small` |
| `DEMO_MODE`, `CAMPUS_TZ` | API | `false`, `Asia/Kolkata` |

Build-time (the web app, written by `npm run deploy`): `VITE_CLERK_PUBLISHABLE_KEY` (public), `VITE_API_URL` (empty, same origin).

## Appendix B: Port reference for the LiveKit host

See section 9.1. Nothing else on the host is reachable from the internet. Management is through Session Manager only.

## Appendix C: Files in this folder

| File | Purpose |
| --- | --- |
| `AWS_DEPLOYMENT_GUIDE.md` | This guide |
| `AWS_DEPLOYMENT_QUICKSTART.md` / `.pdf` | The 3-page essentials version |
| `aws-livekit-and-extras.patch` | The code additions the guide relies on. Apply with `git apply` |
