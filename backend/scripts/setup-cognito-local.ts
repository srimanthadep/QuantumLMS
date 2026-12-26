// Local sign-in without AWS. Run `npm run cognito:local` in one terminal (the emulator, on :9229), then `npm run cognito:setup`:
// it creates the user pool, the web client and a group per role, and writes their ids to backend/.env and frontend/.env.local.
// Then add people with `npm run accounts:create`. On AWS the pool comes from deploy/cognito-setup.sh.
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { fileURLToPath, pathToFileURL } from "node:url"
import {
  CognitoIdentityProviderClient, CreateGroupCommand, CreateUserPoolClientCommand, CreateUserPoolCommand, ListUserPoolClientsCommand, ListUserPoolsCommand,
} from "@aws-sdk/client-cognito-identity-provider"
import { GROUP_ROLES } from "../src/auth/tokens.js"

const NAME = "quantum-lms"

export async function setupLocalPool(endpoint: string, region: string): Promise<{ poolId: string; clientId: string }> {
  const client = new CognitoIdentityProviderClient({ region, endpoint, credentials: { accessKeyId: "local", secretAccessKey: "local" } })
  let poolId = (await client.send(new ListUserPoolsCommand({ MaxResults: 60 }))).UserPools?.find((p) => p.Name === NAME)?.Id
  poolId ??= (await client.send(new CreateUserPoolCommand({
    PoolName: NAME, /* The emulator turns "none" into "email", and only email changes how usernames work. */ UsernameAttributes: ["phone_number"], AutoVerifiedAttributes: ["email"], UsernameConfiguration: { CaseSensitive: false },
    Policies: { PasswordPolicy: { MinimumLength: 6, RequireLowercase: false, RequireUppercase: false, RequireNumbers: false, RequireSymbols: false, TemporaryPasswordValidityDays: 30 } },
  }))).UserPool!.Id!
  let clientId = (await client.send(new ListUserPoolClientsCommand({ UserPoolId: poolId, MaxResults: 60 }))).UserPoolClients?.[0]?.ClientId
  clientId ??= (await client.send(new CreateUserPoolClientCommand({
    UserPoolId: poolId, ClientName: "web", GenerateSecret: false, ExplicitAuthFlows: ["ALLOW_USER_PASSWORD_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"],
    ReadAttributes: ["email", "email_verified", "name"], WriteAttributes: ["email", "name"],
  }))).UserPoolClient!.ClientId!
  for (const [group] of GROUP_ROLES) await client.send(new CreateGroupCommand({ UserPoolId: poolId, GroupName: group })).catch((e: Error) => { if (e.name !== "GroupExistsException") throw e })
  return { poolId, clientId }
}

function writeEnv(file: URL, values: Record<string, string>) {
  const path = fileURLToPath(file), lines = existsSync(path) ? readFileSync(path, "utf8").split(/\r?\n/) : []
  for (const [key, value] of Object.entries(values)) {
    const at = lines.findIndex((l) => l.startsWith(`${key}=`))
    if (at >= 0) lines[at] = `${key}=${value}`
    else lines.push(`${key}=${value}`)
  }
  writeFileSync(path, `${lines.join("\n").trimEnd()}\n`)
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const endpoint = process.env.COGNITO_ENDPOINT || "http://localhost:9229", region = process.env.COGNITO_REGION || "ap-south-1"
  const { poolId, clientId } = await setupLocalPool(endpoint, region)
  writeEnv(new URL("../.env", import.meta.url), { COGNITO_REGION: region, COGNITO_USER_POOL_ID: poolId, COGNITO_CLIENT_ID: clientId, COGNITO_ENDPOINT: endpoint })
  writeEnv(new URL("../../frontend/.env.local", import.meta.url), { VITE_COGNITO_REGION: region, VITE_COGNITO_CLIENT_ID: clientId, VITE_COGNITO_ENDPOINT: endpoint })
  console.log(`Pool ${poolId} and client ${clientId} written to backend/.env and frontend/.env.local`)
}
