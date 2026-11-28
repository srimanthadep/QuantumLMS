// Runs the self-hosted LiveKit media server for QuantumLive on this machine, with the key and secret from backend/.env.
//   npm run livekit:local
// The server binary lives in backend/.data/livekit (git-ignored). Get it from https://github.com/livekit/livekit/releases
// (livekit_<version>_windows_amd64.zip on Windows) and unzip it there. In production, run LiveKit on its own host
// with TLS (see https://docs.livekit.io/home/self-hosting/deployment/) and point LIVEKIT_URL at its wss:// address.
import { spawn } from "node:child_process"
import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"

const key = process.env.LIVEKIT_API_KEY
const secret = process.env.LIVEKIT_API_SECRET
if (!key || !secret || secret.length < 32) {
  console.error("Set LIVEKIT_API_KEY and LIVEKIT_API_SECRET (at least 32 characters) in backend/.env first.")
  process.exit(1)
}
const dir = path.resolve(".data/livekit")
const binary = path.join(dir, process.platform === "win32" ? "livekit-server.exe" : "livekit-server")
if (!existsSync(binary)) {
  console.error(`LiveKit server not found at ${binary}. Download it from https://github.com/livekit/livekit/releases and unzip it there.`)
  process.exit(1)
}
const port = Number(new URL(process.env.LIVEKIT_URL ?? "ws://localhost:7880").port || 7880)
mkdirSync(dir, { recursive: true })
const config = path.join(dir, "livekit.yaml")
// Media over UDP 50000-50200 (TCP 7881 as a fallback); signalling on the LIVEKIT_URL port. Fine for one machine or a LAN.
writeFileSync(config, [
  `port: ${port}`,
  "bind_addresses: ['0.0.0.0']",
  "rtc:",
  "  tcp_port: 7881",
  "  port_range_start: 50000",
  "  port_range_end: 50200",
  "  use_external_ip: false",
  "keys:",
  `  ${key}: ${secret}`,
  "logging:",
  "  level: info",
  "room:",
  "  empty_timeout: 300",
  "  departure_timeout: 30",
  // Who entered and left each class goes to the API, signed with this key: that is QuantumLive's verified attendance.
  "webhook:",
  `  api_key: ${key}`,
  "  urls:",
  `    - ${(process.env.PUBLIC_API_URL ?? "http://localhost:4000").replace(/\/$/, "")}/api/quantumlive/webhook`,
  "",
].join("\n"))
console.log(`QuantumLive media server on ws://localhost:${port}`)
const child = spawn(binary, ["--config", config], { stdio: "inherit" })
const stop = () => child.kill()
process.on("SIGINT", stop)
process.on("SIGTERM", stop)
child.on("exit", (code) => process.exit(code ?? 0))
