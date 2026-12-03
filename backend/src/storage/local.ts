import { createHmac, timingSafeEqual } from "node:crypto"
import { pipeline } from "node:stream/promises"
import { Transform } from "node:stream"
import { createReadStream, createWriteStream } from "node:fs"
import { mkdir, open, readFile, readdir, rm, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import type { Storage } from "./storage.js"

/**
 * Development storage on the local disk. Upload and download links are API routes carrying an HMAC-signed,
 * expiring token, so the browser flow is the same as with S3 presigned URLs.
 */
export interface LocalToken {
  op: "put" | "get"
  key: string
  exp: number
  type?: string
  max?: number
  name?: string
}

export function createLocalStorage(opts: { dir: string; secret: string; basePath?: string }) {
  const root = path.resolve(opts.dir)
  const base = opts.basePath ?? "/api/local-files"
  const sign = (t: LocalToken) => {
    const body = Buffer.from(JSON.stringify(t)).toString("base64url")
    const mac = createHmac("sha256", opts.secret).update(body).digest("base64url")
    return `${body}.${mac}`
  }
  const fileFor = (key: string) => {
    const p = path.resolve(root, key)
    if (!p.startsWith(root + path.sep)) throw new Error("invalid storage key")
    return p
  }

  const storage: Storage & {
    verify(token: string): LocalToken | null
    write(key: string, data: Buffer, contentType?: string): Promise<void>
    pathOf(key: string): string
  } = {
    async createUpload({ key, contentType, maxBytes }) {
      const exp = Date.now() + 600_000
      const token = sign({ op: "put", key, exp, type: contentType, max: maxBytes })
      return { key, url: `${base}/${token}`, method: "PUT", headers: { "Content-Type": contentType }, expiresAt: new Date(exp).toISOString() }
    },
    async createDownloadUrl(key, o = {}) {
      return `${base}/${sign({ op: "get", key, exp: Date.now() + (o.expiresInSeconds ?? 300) * 1000, name: o.filename })}`
    },
    async head(key) {
      try {
        const s = await stat(fileFor(key))
        const contentType = await readFile(fileFor(key) + ".content-type", "utf8").catch(() => undefined)
        return s.isFile() ? { size: s.size, contentType } : null
      } catch {
        return null
      }
    },
    async remove(keys) {
      await Promise.all(keys.flatMap((k) => [rm(fileFor(k), { force: true }), rm(fileFor(k) + ".content-type", { force: true })]))
    },
    async list(prefix) {
      const dir = fileFor(prefix.replace(/\/+$/, "") + "/x").replace(/[\\/]x$/, "")
      const out: string[] = []
      const walk = async (d: string) => {
        let entries
        try {
          entries = await readdir(d, { withFileTypes: true })
        } catch {
          return
        }
        for (const e of entries) {
          const p = path.join(d, e.name)
          if (e.isDirectory()) await walk(p)
          else if (!e.name.endsWith(".content-type")) out.push(path.relative(root, p).split(path.sep).join("/"))
        }
      }
      await walk(dir)
      return out
    },
    async read(key, maxBytes) {
      let handle
      try {
        handle = await open(fileFor(key), "r")
      } catch {
        return null
      }
      try {
        const { size } = await handle.stat()
        const data = Buffer.alloc(Math.min(size, maxBytes))
        await handle.read(data, 0, data.length, 0)
        return { data, size }
      } finally {
        await handle.close()
      }
    },
    async put(key, data, contentType) {
      const p = fileFor(key)
      await mkdir(path.dirname(p), { recursive: true })
      await writeFile(p, data)
      if (contentType) await writeFile(p + ".content-type", contentType)
    },
    async putStream(key, data, size, contentType) {
      const p = fileFor(key)
      await mkdir(path.dirname(p), { recursive: true })
      let bytes = 0
      const limit = new Transform({ transform(chunk, _enc, cb) { bytes += chunk.length; cb(bytes > size ? new Error("Upload too large") : null, chunk) } })
      try {
        await pipeline(data, limit, createWriteStream(p))
        if (bytes !== size) throw new Error("Incomplete upload")
        await writeFile(p + ".content-type", contentType)
      } catch (error) { await rm(p, { force: true }); throw error }
    },
    async getBuffer(key) {
      try {
        return await readFile(fileFor(key))
      } catch {
        return null
      }
    },
    async stream(key, range) {
      const p = fileFor(key)
      let s
      try {
        s = await stat(p)
        if (!s.isFile()) return null
      } catch {
        return null
      }
      const totalSize = s.size
      let start = 0
      let end = totalSize - 1
      let statusCode = 200
      let contentRange: string | undefined = undefined

      if (range) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(range)
        if (!match || (!match[1] && !match[2])) throw new Error("Invalid byte range")
        start = match[1] ? Number(match[1]) : Math.max(0, totalSize - Number(match[2]))
        end = match[1] && match[2] ? Math.min(Number(match[2]), totalSize - 1) : totalSize - 1
        if (start < 0 || start > end || start >= totalSize) throw new Error("Invalid byte range")
        statusCode = 206
        contentRange = `bytes ${start}-${end}/${totalSize}`
      }

      const stream = createReadStream(p, { start, end })
      return {
        stream,
        contentLength: end - start + 1,
        contentRange,
        contentType: "video/mp4",
        acceptRanges: "bytes",
        statusCode,
      }
    },
    verify(token) {
      const [body, mac] = token.split(".")
      if (!body || !mac) return null
      const expected = createHmac("sha256", opts.secret).update(body).digest()
      const given = Buffer.from(mac, "base64url")
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
      try {
        const t = JSON.parse(Buffer.from(body, "base64url").toString()) as LocalToken
        return t.exp > Date.now() ? t : null
      } catch {
        return null
      }
    },
    async write(key, data, contentType) {
      const p = fileFor(key)
      await mkdir(path.dirname(p), { recursive: true })
      await writeFile(p, data)
      if (contentType) await writeFile(p + ".content-type", contentType)
    },
    pathOf: fileFor,
  }
  return storage
}

export type LocalStorage = ReturnType<typeof createLocalStorage>
