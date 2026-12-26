import {
  AdminAddUserToGroupCommand, AdminCreateUserCommand, AdminDisableUserCommand, AdminEnableUserCommand, AdminGetUserCommand,
  AdminSetUserPasswordCommand, AdminUserGlobalSignOutCommand, CognitoIdentityProviderClient, GetUserCommand,
} from "@aws-sdk/client-cognito-identity-provider"
import type { Config } from "../config.js"
import type { Role } from "../db/schema.js"
import { conflict, unauthorized } from "../errors.js"
import { ROLE_GROUP } from "./tokens.js"

export interface AuthProfile {
  email: string
  emailVerified: boolean
  name?: string
}

/** The Cognito calls the API makes. An interface so tests run without a user pool. */
export interface AuthGateway {
  /** The signed-in user's email and name, read with their own access token the first time the API sees them. */
  getProfile(user: { sub: string; token: string }): Promise<AuthProfile>
  /** Creates an account whose starting password must be changed at the first sign-in. Throws a conflict when the username is taken. */
  createUser(input: { username: string; email: string; name: string; role: Role; password: string }): Promise<{ sub: string }>
  /** `permanent: false` makes it a starting password again. */
  setPassword(username: string, password: string, permanent: boolean): Promise<void>
  setEnabled(username: string, enabled: boolean): Promise<void>
  /** Ends every session of the user on every device. */
  signOutEverywhere(username: string): Promise<void>
}

export function createCognitoGateway(config: Pick<Config, "COGNITO_REGION" | "COGNITO_ENDPOINT" | "COGNITO_USER_POOL_ID">): AuthGateway {
  const emulated = Boolean(config.COGNITO_ENDPOINT)
  // On AWS the credentials come from the server's IAM role, so there are no keys to store.
  const client = new CognitoIdentityProviderClient({
    region: config.COGNITO_REGION,
    ...(emulated ? { endpoint: config.COGNITO_ENDPOINT, credentials: { accessKeyId: "local", secretAccessKey: "local" } } : {}),
  })
  const pool = config.COGNITO_USER_POOL_ID!
  const attributes = (list: { Name?: string; Value?: string }[] = []) => Object.fromEntries(list.map((a) => [a.Name ?? "", a.Value ?? ""]))
  return {
    async getProfile({ token }) {
      try {
        const a = attributes((await client.send(new GetUserCommand({ AccessToken: token }))).UserAttributes)
        return { email: a.email ?? "", emailVerified: a.email_verified === "true", name: a.name || undefined }
      } catch (e) {
        if (["NotAuthorizedException", "UserNotFoundException"].includes((e as Error).name)) throw unauthorized("Your session expired. Sign in again.")
        throw e
      }
    },
    async createUser({ username, email, name, role, password }) {
      let user
      try {
        user = attributes((await client.send(new AdminCreateUserCommand({ UserPoolId: pool, Username: username, TemporaryPassword: password, MessageAction: "SUPPRESS",
          UserAttributes: [{ Name: "email", Value: email }, { Name: "email_verified", Value: "true" }, { Name: "name", Value: name }] }))).User?.Attributes)
      } catch (e) {
        if ((e as Error).name !== "UsernameExistsException") throw e
        // Left by an attempt that stopped before the database was updated: the same person's account is picked up again.
        const found = await client.send(new AdminGetUserCommand({ UserPoolId: pool, Username: username }))
        user = attributes(found.UserAttributes)
        if (found.UserStatus !== "FORCE_CHANGE_PASSWORD" || user.email?.toLowerCase() !== email.toLowerCase()) throw conflict(`The username "${username}" is taken`)
        await client.send(new AdminSetUserPasswordCommand({ UserPoolId: pool, Username: username, Password: password, Permanent: false }))
      }
      if (!user.sub) throw new Error("Cognito did not return a user id")
      await client.send(new AdminAddUserToGroupCommand({ UserPoolId: pool, Username: username, GroupName: ROLE_GROUP[role] }))
      return { sub: user.sub }
    },
    async setPassword(username, password, permanent) {
      await client.send(new AdminSetUserPasswordCommand({ UserPoolId: pool, Username: username, Password: password, Permanent: permanent }))
    },
    async setEnabled(username, enabled) {
      await client.send(new (enabled ? AdminEnableUserCommand : AdminDisableUserCommand)({ UserPoolId: pool, Username: username }))
    },
    async signOutEverywhere(username) {
      // The emulator has no global sign-out; the API's sessions_revoked_at check still ends the old sessions there.
      if (!emulated) await client.send(new AdminUserGlobalSignOutCommand({ UserPoolId: pool, Username: username }))
    },
  }
}
