# Quantum LMS on AWS: Deployment Quick Guide

The essentials to deploy the project from GitLab to AWS, including live classes (LiveKit), video encoding, audio and text extraction (transcripts), slides and AI. Full details, troubleshooting and costs are in `AWS_DEPLOYMENT_GUIDE.md`.

> **Status:** the CDK additions were type-checked and synthesized, but not deployed to a real AWS account, and Docker images were not built. Expect small fixes on the first run.

## What gets deployed

| Part | Runs on | Needed for |
| --- | --- | --- |
| Web app | S3 + CloudFront (`learn.example.com`) | the site |
| API | ECS Fargate behind a private load balancer | everything; runs DB migrations on start |
| **Media worker** | ECS Fargate, 4 vCPU / 8 GB (ffmpeg + Whisper) | **video encoding, audio extraction, transcripts and chapters, cover images.** Without it uploads wait in the queue forever |
| **LiveKit** | one EC2 host + Elastic IP (`live.example.com`) | QuantumLive classes, verified attendance |
| Uploads | private S3 bucket | videos and files (direct browser upload) |
| Database | Supabase (tested) or RDS PostgreSQL 15+ | data |
| Sign-in / AI | Clerk production / Google Gemini | login and roles / AI features |

## 1. Prepare

- Tools: Git, Node 22+, **Docker running**, AWS CLI v2. Sign in: `aws sso login --profile quantum`, then `export AWS_PROFILE=quantum`.
- Own a domain. LiveKit needs `wss://`, which needs a certificate and a DNS name.
- Region: **`ap-south-1`** (students in India) for LiveKit; keep the API and database in one region.
- Merge branch `feat/clerk-auth` into `main` first. Never put secrets in the repo, chat or tickets (rotate any key that was ever pasted in chat).

```bash
git clone https://gitlab.quantumschool.ai/anii678/quantumonlinelms.git && cd quantumonlinelms
git checkout -b chore/aws-deploy
git apply docs/deployment/aws-livekit-and-extras.patch     # adds LiveKit stack, Gemini/LiveKit secrets, domain, LibreOffice option
cd infra && npm ci && npx tsc --noEmit && npx cdk bootstrap aws://<ACCOUNT>/ap-south-1
```

## 2. Database

Empty PostgreSQL 15+. Migrations run automatically when the API starts. **Do not run `db:seed` in production** (demo-only; it refuses).
Supabase: use the **session pooler** string (port 5432); the smallest plan allows 15 clients, so keep `apiTasks` at 1 to 2. RDS: private subnet, Multi-AZ, backups on, allow 5432 only from the task security groups, pass the RDS CA bundle as `DATABASE_CA_CERT`.

## 3. Clerk (production instance)

1. Copy `pk_live_…` and `sk_live_…`. Add your site domain in Clerk Domains and create the DNS records it shows.
2. Sessions, Customize session token: `{ "role": "{{user.public_metadata.role}}" }`
3. Sign up once on the live site, then set that user's **Public metadata** to `{ "role": "Super Admin" }` and sign in again. Teachers are invited from the admin screens.

## 4. Secrets (Secrets Manager)

Put each value in a temp file outside the repo, create the secret, delete the file. Note each ARN.

```bash
R=ap-south-1
aws secretsmanager create-secret --region $R --name quantum-lms/database-url    --secret-string file:///tmp/db.txt      # DATABASE_URL
aws secretsmanager create-secret --region $R --name quantum-lms/clerk-secret-key --secret-string file:///tmp/clerk.txt   # sk_live_...
aws secretsmanager create-secret --region $R --name quantum-lms/gemini-api-key   --secret-string file:///tmp/gemini.txt  # NEW key
printf '{"LIVEKIT_API_KEY":"API%s","LIVEKIT_API_SECRET":"%s"}' "$(openssl rand -hex 6)" "$(openssl rand -base64 48 | tr -d '/+=' | cut -c1-48)" > /tmp/lk.json
aws secretsmanager create-secret --region $R --name quantum-lms/livekit --secret-string file:///tmp/lk.json   # JSON, names exactly as shown
```

## 5. Certificate for the site

AWS Certificate Manager in **`us-east-1`**: request a certificate for `learn.example.com`, validate by DNS, wait for **Issued**, note the ARN.

## 6. Settings and deploy the app

Add to the `context` block of `infra/cdk.json` (identifiers only, no secrets):

```json
"mediaWorker": "true", "libreOffice": "true", "campusTz": "Asia/Kolkata", "apiTasks": "1",
"siteDomain": "learn.example.com", "certificateArn": "<us-east-1 ACM ARN>",
"clerkAuthorizedParties": "https://learn.example.com",
"geminiSecretArn": "<gemini ARN>", "liveKitSecretArn": "<livekit ARN>",
"liveKitDomain": "live.example.com", "liveKitWebhookBase": "https://learn.example.com", "liveKitRegion": "ap-south-1"
```

```bash
cd infra
npm run deploy -- --region ap-south-1 --profile quantum \
  --secret-arn <database-url ARN> --clerk-secret-arn <clerk ARN> --clerk-publishable-key pk_live_xxx
```

First run: 20 to 30 minutes. Then DNS: **`learn.example.com` CNAME to the `CloudFrontDomain` output**. Check `curl https://learn.example.com/api/health` returns `{"ok":true,...}` and sign in as the Super Admin.

## 7. Deploy LiveKit (live classes)

```bash
npx cdk deploy QuantumLmsLiveKit --profile quantum
```

1. Create DNS **A record: `live.example.com` to the `ElasticIp` output** straight away (the certificate needs it).
2. Wait about 3 minutes, then `curl https://live.example.com/` must print `OK`. If not: `aws ssm start-session --target <InstanceId>`, then `cd /opt/livekit && docker compose logs caddy livekit`. LiveKit restarting a few times until the certificate exists is normal.
3. Security group opens only: TCP 80, 443, 7881, 5349 and UDP 50000-60000, 3478. No SSH.
4. If you added `liveKitDomain` after step 6, run `npm run deploy` again so the API gets the LiveKit settings.

## 8. How encoding and extraction work (nothing extra to install)

The media worker claims each upload job, then: probes with `ffprobe`; **extracts audio** (16 kHz mono WAV); **transcribes it** with faster-whisper "small" (model baked into the image, pinned revision) into timed text for captions, search and chapters; **encodes** playable MP4 variants; picks the **cover frame** (Gemini edits it if the key is set). Limits: 5 GiB, 8 hours, 6-hour job timeout, 50 GB scratch. One job at a time: if transcription is slow raise `workerCpu` (up to 16 vCPU). PowerPoint to slides uses LibreOffice in the API (`libreOffice: "true"`, 2 GB).

## 9. Acceptance test

| Check | Pass when |
| --- | --- |
| `/api/health`, sign-in, role guard | OK; a student opening `/teacher` is sent back |
| Upload a 2-minute video with speech | reaches 100%, plays, has captions, chapters and a cover |
| Upload a `.pptx` | becomes a slideshow |
| AI hint / Clover | answers |
| QuantumLive class, student on mobile data | audio, video, chat, mute/remove work |
| After the class | attendance shows minutes in class (webhook works) |
| Host recording | appears in the encoding queue and plays |

## 10. Must-know

- **Cost:** about USD 300 to 400 per month always-on (NAT, load balancer, tasks, worker, LiveKit host) plus the database. LiveKit data transfer is about 6 USD per class-hour with 100 viewers. Set an AWS Budget alert.
- **Updates:** merge to `main` and run the same `npm run deploy` command; failed releases roll back automatically. Back up the database before releases with migrations.
- **LiveKit limits:** one host (no redundancy); networks allowing only port 443 may not connect (needs LiveKit's layer-4 setup); the container restarts weekly Sunday 21:00 UTC to reload the certificate; the key pair is read only at first boot, so rotating it means editing `/opt/livekit/livekit.yaml` and `docker compose restart livekit`.
- **Common failures:** videos stuck "queued" means `mediaWorker` is not `"true"`; every API call 401 means Clerk keys, `clerkAuthorizedParties` or the role claim are wrong; "QuantumLive isn't set up" means the LiveKit settings did not reach the API; empty attendance means `liveKitWebhookBase` is not the public site URL.
- **Remove:** `npx cdk destroy QuantumLmsLiveKit` then `npx cdk destroy QuantumLmsApp -c databaseSecretArn=… -c clerkSecretArn=…`. The uploads bucket, database and secrets are kept.
