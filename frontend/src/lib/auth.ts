import { useSyncExternalStore } from "react"

/**
 * Sign-in with Amazon Cognito, straight from the browser over HTTPS (the app client has no secret). The API checks the
 * access token on every request; this file only gets, keeps and renews it.
 */
const REGION = (import.meta.env.VITE_COGNITO_REGION as string | undefined) || "ap-south-1"
const CLIENT_ID = import.meta.env.VITE_COGNITO_CLIENT_ID as string | undefined
/** Only set for the local emulator. */
const ENDPOINT = (import.meta.env.VITE_COGNITO_ENDPOINT as string | undefined) || `https://cognito-idp.${REGION}.amazonaws.com/`
export const isAuthConfigured = Boolean(CLIENT_ID)

const STORE = "lms_auth"
/** Renew this long before the token expires, so a request never carries a dying one. */
const RENEW_BEFORE_MS = 5 * 60_000

interface Tokens { userId: string; username: string; access: string; refresh: string; expiresAt: number }
interface AuthResult { AccessToken: string; RefreshToken?: string }

const MESSAGES: Record<string, string> = {
  UserNotFoundException: "That username or password isn't right.",
  UsernameExistsException: "That username is taken. Try another one.",
  CodeMismatchException: "That code isn't right. Check the email and try again.",
  ExpiredCodeException: "That code has expired. Ask for a new one.",
  LimitExceededException: "Too many attempts. Wait a few minutes and try again.",
  TooManyRequestsException: "Too many attempts. Wait a moment and try again.",
  TooManyFailedAttemptsException: "Too many attempts. Wait a few minutes and try again.",
  InvalidPasswordException: "Choose a longer password.",
  InvalidParameterException: "Some of the details aren't valid. Check them and try again.",
}

/** `code` is Cognito's error name; the message is safe to show. */
export class AuthError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = "AuthError"
    this.code = code
  }
}

async function cognito<T>(action: string, body: Record<string, unknown>): Promise<T> {
  let res: Response
  try {
    res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/x-amz-json-1.1", "X-Amz-Target": `AWSCognitoIdentityProviderService.${action}` },
      body: JSON.stringify(body),
    })
  } catch {
    throw new AuthError("network", "Can't reach the sign-in service. Check your connection and try again.")
  }
  const data = (await res.json().catch(() => ({}))) as T & { __type?: string; message?: string }
  if (res.ok) return data
  const code = (data.__type ?? "").split("#").pop() || "unknown"
  if (code === "NotAuthorizedException") {
    const m = data.message ?? ""
    throw new AuthError(code, /disabled/i.test(m) ? "This account is disabled. Contact support."
      : /expired/i.test(m) && /password/i.test(m) ? "Your starting password has expired. Ask your administrator for a new one."
      : /attempts/i.test(m) ? MESSAGES.TooManyFailedAttemptsException
      : /cannot be reset/i.test(m) ? "Sign in with your starting password first, or ask your administrator to reset it."
      : /session/i.test(m) ? "That took too long. Sign in again."
      : "That username or password isn't right.")
  }
  throw new AuthError(code, MESSAGES[code] ?? "Something went wrong. Try again.")
}

// The signed-in person on this device. Kept in localStorage, so every tab shares one sign-in.
let raw: string | null = null
let tokens: Tokens | null = null
const listeners = new Set<() => void>()

function current(): Tokens | null {
  let next: string | null = null
  try { next = localStorage.getItem(STORE) } catch { return tokens }
  if (next !== raw) {
    raw = next
    try { tokens = next ? (JSON.parse(next) as Tokens) : null } catch { tokens = null }
  }
  return tokens
}

function save(next: Tokens | null) {
  tokens = next
  raw = next && JSON.stringify(next)
  try {
    if (raw) localStorage.setItem(STORE, raw)
    else localStorage.removeItem(STORE)
  } catch { /* Private browsing without storage: signed in until the tab closes. */ }
  listeners.forEach((l) => l())
}

function keep(result: AuthResult, refresh = "") {
  const part = result.AccessToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")
  const claims = JSON.parse(atob(part)) as { sub: string; username: string; iat: number; exp: number }
  // The token's own lifetime, counted from now, so a wrong clock on this device doesn't matter.
  save({ userId: claims.sub, username: claims.username, access: result.AccessToken, refresh: result.RefreshToken ?? refresh, expiresAt: Date.now() + (claims.exp - claims.iat) * 1000 })
}

function subscribe(listener: () => void) {
  const onStorage = (e: StorageEvent) => { if (e.key === STORE || e.key === null) listener() }
  listeners.add(listener)
  window.addEventListener("storage", onStorage)
  return () => { listeners.delete(listener); window.removeEventListener("storage", onStorage) }
}

/** The Cognito id of whoever is signed in on this device, or null. Follows sign-ins and sign-outs in other tabs. */
export const useSignedInId = () => useSyncExternalStore(subscribe, () => current()?.userId ?? null)

let renewing: Promise<string | null> | null = null

/** A working access token for the API, renewed when it is about to expire. Null when signed out. */
export async function accessToken(): Promise<string | null> {
  const t = current()
  if (!t) return null
  if (t.expiresAt - Date.now() > RENEW_BEFORE_MS) return t.access
  renewing ??= cognito<{ AuthenticationResult: AuthResult }>("InitiateAuth", { AuthFlow: "REFRESH_TOKEN_AUTH", ClientId: CLIENT_ID, AuthParameters: { REFRESH_TOKEN: t.refresh } })
    .then((r) => {
      // Signed out, or someone else signed in, while this was on its way.
      if (current()?.refresh !== t.refresh) return current()?.access ?? null
      keep(r.AuthenticationResult, t.refresh)
      return current()!.access
    })
    .catch((e: unknown) => {
      if (["NotAuthorizedException", "UserNotFoundException"].includes((e as AuthError).code)) {
        if (current()?.refresh === t.refresh) save(null)
        return null
      }
      if (t.expiresAt > Date.now()) return t.access
      throw e
    })
    .finally(() => { renewing = null })
  return renewing
}

/** Cognito ignores capitals in usernames; people type spaces by accident. */
const name = (username: string) => username.trim().toLowerCase()

interface SignInReply { AuthenticationResult?: AuthResult; ChallengeName?: string; Session?: string; ChallengeParameters?: { USER_ID_FOR_SRP?: string } }

/** Signs in, or returns the challenge to answer with chooseNewPassword when the account still has its starting password. */
export async function signIn(username: string, password: string): Promise<{ username: string; session: string } | null> {
  const r = await cognito<SignInReply>("InitiateAuth", { AuthFlow: "USER_PASSWORD_AUTH", ClientId: CLIENT_ID, AuthParameters: { USERNAME: name(username), PASSWORD: password } })
  if (r.AuthenticationResult) { keep(r.AuthenticationResult); return null }
  if (r.ChallengeName === "NEW_PASSWORD_REQUIRED") return { username: r.ChallengeParameters?.USER_ID_FOR_SRP ?? name(username), session: r.Session ?? "" }
  throw new AuthError("unsupported", "This account needs a sign-in step this site doesn't support. Contact support.")
}

export async function chooseNewPassword(challenge: { username: string; session: string }, password: string) {
  const r = await cognito<SignInReply>("RespondToAuthChallenge", { ChallengeName: "NEW_PASSWORD_REQUIRED", ClientId: CLIENT_ID, Session: challenge.session, ChallengeResponses: { USERNAME: challenge.username, NEW_PASSWORD: password } })
  if (!r.AuthenticationResult) throw new AuthError("unsupported", "Couldn't finish signing in. Try again.")
  keep(r.AuthenticationResult)
}

export const signUp = (p: { username: string; fullName: string; email: string; password: string }) =>
  cognito("SignUp", { ClientId: CLIENT_ID, Username: name(p.username), Password: p.password, UserAttributes: [{ Name: "email", Value: p.email.trim().toLowerCase() }, { Name: "name", Value: p.fullName.trim() }] })
export const confirmSignUp = (username: string, code: string) => cognito("ConfirmSignUp", { ClientId: CLIENT_ID, Username: name(username), ConfirmationCode: code.trim() })
export const resendCode = (username: string) => cognito("ResendConfirmationCode", { ClientId: CLIENT_ID, Username: name(username) })

export const forgotPassword = (username: string) => cognito("ForgotPassword", { ClientId: CLIENT_ID, Username: name(username) })
export const resetPassword = (username: string, code: string, password: string) =>
  cognito("ConfirmForgotPassword", { ClientId: CLIENT_ID, Username: name(username), ConfirmationCode: code.trim(), Password: password })

export async function changePassword(currentPassword: string, password: string) {
  try {
    await cognito("ChangePassword", { AccessToken: await accessToken(), PreviousPassword: currentPassword, ProposedPassword: password })
  } catch (e) {
    throw (e as AuthError).code === "NotAuthorizedException" ? new AuthError("NotAuthorizedException", "Your current password isn't right.") : e
  }
}

/** Signs out on this device: forgets the tokens and ends the session at Cognito. */
export async function signOutHere() {
  const refresh = current()?.refresh
  save(null)
  if (refresh) await cognito("RevokeToken", { ClientId: CLIENT_ID, Token: refresh }).catch(() => undefined)
}

/** Passwords people choose themselves. */
export const MIN_PASSWORD = 8
/** What's wrong with a newly chosen password, or null. `previous` is the one it replaces. */
export function passwordProblem(password: string, repeat: string, previous = ""): string | null {
  if (password.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters.`
  if (password === previous) return "Choose a password you haven't used here before."
  if (password !== repeat) return "The two passwords don't match."
  return null
}
