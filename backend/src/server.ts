import { buildApp } from "./app.js"
import { createContext } from "./bootstrap.js"
import { loadConfig } from "./config.js"
import { modules, startJobs } from "./modules.js"

const config = loadConfig()
const ctx = createContext(config)
const app = await buildApp(ctx, { modules })
const stopJobs = startJobs(ctx, app.log)

let closing = false
async function shutdown(signal: string, code = 0) {
  if (closing) return
  closing = true
  app.log.info({ signal }, "shutting down")
  stopJobs()
  await app.close().catch(() => undefined)
  await ctx.pool.end().catch(() => undefined)
  process.exit(code)
}
process.on("SIGTERM", () => void shutdown("SIGTERM"))
process.on("SIGINT", () => void shutdown("SIGINT"))
process.on("unhandledRejection", (err) => {
  app.log.error({ err }, "unhandled rejection")
})
// After an uncaught exception the process state is unknown: exit and let Docker restart a clean one.
process.on("uncaughtException", (err) => {
  app.log.fatal({ err }, "uncaught exception")
  void shutdown("uncaughtException", 1)
})

await app.listen({ port: config.PORT, host: config.HOST })
