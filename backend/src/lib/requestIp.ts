import { AsyncLocalStorage } from "node:async_hooks"
import type { FastifyInstance } from "fastify"

const store = new AsyncLocalStorage<string>()

/** The client address of the request being handled; null in background jobs. */
export const requestIp = () => store.getStore() ?? null

/** Makes requestIp() work inside every handler. Set again before validation, because reading a body can lose the async context. */
export function trackRequestIp(app: FastifyInstance) {
  app.addHook("onRequest", (req, _reply, done) => store.run(req.ip, done))
  app.addHook("preValidation", (req, _reply, done) => store.run(req.ip, done))
}
