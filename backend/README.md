# Quantum LMS API

The backend for the Quantum LMS portals: a Node.js API server on PostgreSQL, with sign-in through Amazon Cognito and uploads in
Amazon S3. It is built to run on AWS (see [Deploying to AWS](#deploying-to-aws)).

- **Server:** Node 22, TypeScript, [Fastify 5](https://fastify.dev), [Drizzle ORM](https://orm.drizzle.team) on
  node-postgres, [zod](https://zod.dev) for input.
- **Database:** any PostgreSQL 15+. Development and the current deployment use a Supabase project **as plain
  PostgreSQL**: tables, constraints and indexes only, all in the `lms` schema. Nothing uses Supabase Auth, Storage, the
  REST/Data API, row-level security, SQL functions, triggers or pg_cron; every rule lives in this server.
- **Sign-in:** Amazon Cognito. The browser signs in with a username and sends the access token; the API verifies it with
  `jose` (signature, issuer, client, expiry) and reads the role from the user's Cognito group, which only the API sets.
- **Files:** S3 with presigned upload and download links. In development a local-disk driver serves HMAC-signed links
  from the API itself.

The teacher, support and admin portals still run on demo data in the browser.

## Layout

| Path | What it holds |
| --- | --- |
| `src/server.ts`, `src/app.ts`, `src/bootstrap.ts` | Process entry, the Fastify app (security headers, CORS, rate limit, errors), wiring |
| `src/config.ts` | Every setting, validated at startup (`.env.example` lists them) |
| `src/auth/` | Cognito token verification, the Cognito gateway, account creation (one at a time and in bulk) |
| `src/db/schema.ts` | The whole data model; `drizzle/` holds the generated migrations |
| `src/db/seed/` | Course content, rubrics, the demo student and the demo evaluator's marking history |
| `src/modules/student/` | `/api/student/*`: courses, quizzes, campus, community, career, support, evaluation results |
| `src/modules/evaluator/` | `/api/evaluator/*`: queue, rubric evaluations, release, re-evaluations, reports, profile |
| `src/storage/` | The storage interface with the S3 and local drivers |
| `scripts/` | Database check, frontend type generation, LiveKit and data scripts |
| `tests/` | Integration tests against the real database with a local token issuer |
| `Dockerfile` | The production image |

## Run it locally

You need Node 22+ and a PostgreSQL database (a Supabase project works; use its **session pooler** connection string).

```powershell
cd backend
npm install
copy .env.example .env            # then fill in DATABASE_URL and UPLOAD_SIGNING_SECRET
npm run db:migrate                # creates the lms schema and tables
npm run db:seed                   # course content and rubrics
npm run dev                       # the API on :4000, restarts on changes
```

Sign-in needs a user pool. Locally that is an emulator, so no AWS account is needed:

```powershell
npm run cognito:local             # leave running in its own terminal
npm run cognito:setup             # once: creates the pool, writes backend/.env and frontend/.env.local
"Admin,admin,admin@example.com,Local Admin" | npm run accounts:create   # needs INITIAL_PASSWORD in backend/.env
```

Then run `npm run dev` in `frontend/`; Vite proxies `/api` to `localhost:4000`. On AWS, `deploy/cognito-setup.sh` creates the pool.

### Settings

| Variable | Meaning |
| --- | --- |
| `DATABASE_URL`, `DATABASE_SSL`, `DATABASE_CA_CERT` | PostgreSQL connection; `require` = TLS without certificate checks, `verify` = checked against the CA |
| `DATABASE_POOL_MAX` | Connections per API process. Supabase's session pooler allows 15 clients in total on the smallest compute size, so keep processes × this below it (or use the transaction pooler, port 6543; the API keeps no session state) |
| `COGNITO_REGION`, `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID` | The user pool and the web app's client. `COGNITO_ENDPOINT` is for the local emulator only |
| `INITIAL_PASSWORD` | The password new accounts start with until their first sign-in (a random one each when unset) |
| `STORAGE_DRIVER` | `s3` in AWS (`S3_BUCKET`, `S3_REGION`), `local` in development (`LOCAL_STORAGE_DIR`, `UPLOAD_SIGNING_SECRET`) |
| `CORS_ORIGINS` | Browser origins allowed to call the API directly (not needed when the site reaches it through `/api` on the same origin) |
| `DEMO_MODE` | Demo accounts, quick launch and "Reset demo data" |
| `CAMPUS_TZ` | Campus time zone for timetables, mentor slots and reports (default `Asia/Kolkata`) |
| `QUIZ_SWEEP_SECONDS` | How often expired quiz attempts are graded in the background (0 turns it off) |

## Accounts and roles

- A Cognito user in no group is a **student**. The roles are `Student`, `Teacher`, `Evaluator`, `Support`, `Admin` and
  `Super Admin`, one group each. A token without a group keeps the role the database already has.
- Administrators add teachers and students in the admin portal. The person gets a username and a starting password they
  must replace at the first sign-in. One email can have one account per role.
- The first request of someone who signed up creates their `lms.users` row from the Cognito profile (verified email, name) and
  runs the role's onboarding: a student profile with starter courses, or an evaluator profile assigned to every
  assessment that has a rubric. An existing learner row with
  the same verified email and no sign-in yet is linked instead of duplicated.
- **Sign out of all devices** (`POST /api/me/sign-out-everywhere`) ends every Cognito session and stores
  `users.sessions_revoked_at`; access tokens issued before it are refused at once.
- **Demo accounts** (with `DEMO_MODE=true`): `aarav.mehta@learner.ai` / `DemoStudent2026` and
  `evaluator@quantumschool.ai` / `DemoEvaluator2026`. Their passwords are public, so password, two-factor and session
  changes are blocked in the UI, and "Reset demo data" restores their data, password and MFA. The evaluator demo
  marks eight seeded learners (on `.invalid` addresses, so nobody can sign in as them) alongside a colleague evaluator.

## What the API enforces

**Students** only ever see and change their own rows; ids in request bodies are ignored. Quiz questions go out without
answers, attempts are timed and graded on the server, and expired attempts are graded lazily on read and by a
background sweep (one instance at a time through a transaction-scoped advisory lock). Submissions take a GitHub link
and/or a file the student uploaded to their own storage folder; graded work, and work an evaluator has started
(`Under Review`), can't be resubmitted. Counters, author fields, ticket numbers and certificates are written by the
server only.

**Evaluators** see only submissions to assessments they're assigned (`evaluator_assignments`); others return 404.

| Step | Endpoint | Rules |
| --- | --- | --- |
| Queue | `GET /api/evaluator/queue` | Every submission with its state: pending, draft, evaluated, released |
| Workspace | `GET /api/evaluator/submissions/:id` (`/file`, `/file/preview`) | Submission, rubric, evaluation, student context; text files up to 200 KB inline |
| Draft | `PUT …/evaluation` | The first save claims the submission (others get 409) and marks it `Under Review` for the student. Points must be whole numbers within each criterion |
| Finish | `POST …/evaluation/finish` | Every criterion scored and 20+ characters of feedback; `release: true` releases at once |
| Reopen / discard | `POST …/evaluation/reopen`, `DELETE …/evaluation` | Only the owner, only before release |
| Release | `POST /api/evaluator/release` | Writes the score (rubric total on the assignment's scale), letter grade and feedback to the submission, marks it `Graded` and notifies the student |
| Re-evaluation | `GET /api/evaluator/reevaluations`, `POST …/:id/start`, `POST …/:id/resolve` | Students ask once per grade, within 14 days (`POST /api/student/assignments/:id/reevaluation`). Taking a request locks it to that evaluator. *Revise* re-scores the rubric and must change the score; *uphold* keeps it. Either way the student gets the explanation |
| Reports | `GET /api/evaluator/reports` | Own pace and turnaround, score spread, grades and criterion averages per assessment, team totals |

Students read a released grade's rubric breakdown at `GET /api/student/assignments/:id/evaluation`.

Letter grades: A+ ≥ 90, A ≥ 85, A- ≥ 80, B+ ≥ 75, B ≥ 70, B- ≥ 65, C+ ≥ 60, C ≥ 55, D ≥ 50, otherwise F.

## Database changes

Edit `src/db/schema.ts`, then:

```powershell
npm run db:generate -- --name <what-changed>   # writes drizzle/NNNN_<name>.sql; review it
npm run db:migrate                             # applies pending migrations (history in lms.__drizzle_migrations)
npm run gen:types                              # rewrites frontend/src/lib/api.types.ts
```

## Tests

```powershell
npm test                     # 46 integration tests: auth, student, evaluator (about 3 minutes against Supabase)
npm run typecheck
```

The tests use the real database with a local token issuer and a fake Cognito (`cognito.test.ts` uses the emulator); each file tags the accounts it creates
and deletes them afterwards. Browser checks live in `.agents/tasks/redesign-premium-ui/tools/`: `student-flows.mjs`,
`evaluator-flows.mjs` and `smoke.mjs` (they need the API and the site).

## Deploying to AWS

`infra/` is an AWS CDK app (TypeScript) with one stack in one region (default `eu-north-1`); sign-in is a Cognito user pool from
`deploy/cognito-setup.sh`:

- **App:** the **API** from `backend/Dockerfile` on **ECS Fargate** in private subnets, behind an internal Application
  Load Balancer that only CloudFront reaches (a VPC origin); `DATABASE_URL` comes from **Secrets Manager**; each
  container applies pending migrations before the server starts. An **S3** bucket for uploads (private, encrypted,
  CORS for the site's origin). The **site** in a private S3 bucket behind **CloudFront**, which routes `/api/*` to
  the API, so the browser calls it on its own origin.

`npm run deploy` in `infra/` builds the web app with the pool's client id and deploys the stack. See `infra/README.md`. You need an AWS
account signed in on the machine (`aws configure sso`) and Docker running.

## Known limits

- Cognito sends sign-up and reset codes (50 a day until SES is connected); the API sends the rest through Resend.
- Admins can't yet assign assessments to evaluators from a screen: new evaluators get every assessment with a rubric.
- Rubrics are seeded with the course content; there is no rubric editor yet.
- Joining a live class and opening recordings are placeholders until the teacher portal has real sessions.
