# Archived: the first AWS Cognito sign-in

> The app uses Cognito again, rebuilt around usernames in `backend/src/auth/` and `frontend/src/lib/auth.ts`. This older copy
> is only a reference; don't restore it.

This folder keeps the sign-in code the app used before it moved to **Clerk**, exactly as it was in commit `d45d793`.
Nothing here is built, typechecked, linted or deployed; it is a reference copy. The folders mirror the project, so
`legacy/cognito-auth/frontend/src/lib/auth.ts` is the old `frontend/src/lib/auth.ts`.

## What it was

| Part | Files |
| --- | --- |
| Browser sign-in (Amplify + Cognito), quick-login page, password and TOTP screens | `frontend/src/lib/auth.ts`, `frontend/src/lib/account.ts`, `frontend/src/pages/auth/AuthPage.tsx`, `frontend/src/pages/auth/accountAuth.ts`, `frontend/src/components/shared/SecuritySettings.tsx` |
| Session and portal gate | `frontend/src/app/session.tsx`, `frontend/src/app/CognitoGate.tsx`, `frontend/src/app/RequireRole.tsx`, `frontend/src/app/useRoleSwitch.ts`, `frontend/src/app/AppRoutes.tsx`, `frontend/src/main.tsx` |
| Local test-account switcher (Vite plugin) | `frontend/localPasswordAccounts.ts`, `frontend/src/local-password-accounts.d.ts`, `frontend/vite.config.ts`, `frontend/tests/localPasswordAccounts.test.ts` |
| API token checks (Cognito JWKS, `cognito:groups` roles) and the Cognito admin gateway | `backend/src/auth/tokens.ts`, `backend/src/auth/cognito.ts`, `backend/src/auth/users.ts`, `backend/src/config.ts`, `backend/src/bootstrap.ts`, `backend/src/context.ts`, `backend/src/app.ts`, `backend/src/modules/admin/operations.ts` (teacher invites), `backend/src/modules/student/index.ts` and `backend/src/modules/evaluator/index.ts` (demo resets) |
| Cognito scripts (local emulator setup, AWS setup, smoke test, account seeding) | `backend/scripts/setup-cognito.ts`, `backend/scripts/cognito-smoke.ts`, `backend/scripts/provision-local-test-accounts.ts`, `backend/scripts/reset-and-seed-users.ts`, `backend/scripts/destructive-guard.ts` |
| Tests against a fake Cognito | `backend/tests/helpers.ts`, `backend/tests/auth.test.ts`, `backend/tests/admission.test.ts` |
| AWS: the Cognito user pool stack and the deploy that used it | `infra/lib/auth-stack.ts`, `infra/bin/app.ts`, `infra/lib/app-stack.ts`, `infra/scripts/deploy.ts`, `infra/README.md` |
| Settings, packages and docs of that time | `backend/.env.example`, `frontend/.env.example`, `backend/package.json`, `frontend/package.json`, `infra/package.json`, `backend/README.md`, `AGENTS.md` |

## Bringing it back

1. Copy the files back over their counterparts in the project (or `git checkout d45d793 -- <path>` for each).
2. Reinstall the packages they used: `aws-amplify` in `frontend/`, `@aws-sdk/client-cognito-identity-provider` and
   `cognito-local` in `backend/` (see the archived `package.json` files for versions and scripts).
3. The database column changed: Cognito used `users.cognito_sub`; Clerk uses `users.auth_subject`
   (migrations `0027_clerk_auth_subject` and `0028_drop_cognito_sub`). Add `cognito_sub` back with a new migration;
   accounts re-link by verified email on their first Cognito sign-in.
4. Set the `COGNITO_*` settings from the archived `.env.example` files.
