import { DeleteObjectsCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3"
import { getSignedUrl } from "@aws-sdk/s3-request-presigner"
import type { Storage } from "./storage.js"

/** S3 (or S3-compatible) storage. Credentials come from the default chain (the ECS task role in AWS) or explicit access keys (Cloudflare R2). */
export function createS3Storage(opts: {
  bucket: string
  region?: string
  endpoint?: string
  credentials?: { accessKeyId: string; secretAccessKey: string }
  /** Folder every key lives under (e.g. "dev/"), so environments can share a bucket without seeing each other's files. */
  prefix?: string
}): Storage {
  const client = new S3Client({
    region: opts.region ?? "auto",
    // The SDK's default adds a checksum of an empty body to presigned PUT links, so R2 rejects the real upload.
    requestChecksumCalculation: "WHEN_REQUIRED",
    ...(opts.endpoint ? { endpoint: opts.endpoint, forcePathStyle: true } : {}),
    ...(opts.credentials ? { credentials: opts.credentials } : {}),
  })
  const Bucket = opts.bucket
  const P = opts.prefix ?? ""
  const K = (key: string) => P + key
  return {
    async createUpload({ key, contentType, expectedBytes }) {
      const expiresIn = 600
      const url = await getSignedUrl(client, new PutObjectCommand({ Bucket, Key: K(key), ContentType: contentType, ContentLength: expectedBytes }), { expiresIn, signableHeaders: new Set(["content-type", "content-length"]) })
      return { key, url, method: "PUT", headers: { "Content-Type": contentType }, expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString() }
    },
    async createDownloadUrl(key, o = {}) {
      const disposition = o.filename ? `inline; filename="${o.filename.replace(/["\\]/g, "_")}"` : undefined
      return getSignedUrl(client, new GetObjectCommand({ Bucket, Key: K(key), ResponseContentDisposition: disposition }), { expiresIn: o.expiresInSeconds ?? 300 })
    },
    async head(key) {
      try {
        const r = await client.send(new HeadObjectCommand({ Bucket, Key: K(key) }))
        return { size: Number(r.ContentLength ?? 0), contentType: r.ContentType }
      } catch (e) {
        const status = (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode
        if (status === 404 || (e as Error).name === "NotFound") return null
        throw e
      }
    },
    async remove(keys) {
      for (let i = 0; i < keys.length; i += 1000) {
        const chunk = keys.slice(i, i + 1000)
        if (chunk.length) await client.send(new DeleteObjectsCommand({ Bucket, Delete: { Objects: chunk.map((key) => ({ Key: K(key) })), Quiet: true } }))
      }
    },
    async list(prefix) {
      const keys: string[] = []
      let token: string | undefined
      do {
        const r = await client.send(new ListObjectsV2Command({ Bucket, Prefix: K(prefix), ContinuationToken: token }))
        for (const o of r.Contents ?? []) if (o.Key) keys.push(o.Key.slice(P.length))
        token = r.IsTruncated ? r.NextContinuationToken : undefined
      } while (token)
      return keys
    },
    async read(key, maxBytes) {
      try {
        const r = await client.send(new GetObjectCommand({ Bucket, Key: K(key), Range: `bytes=0-${Math.max(0, maxBytes - 1)}` }))
        const data = Buffer.from(await r.Body!.transformToByteArray())
        // ContentRange is "bytes 0-1023/52311": the part after the slash is the object's full size.
        const size = Number(/\/(\d+)$/.exec(r.ContentRange ?? "")?.[1] ?? r.ContentLength ?? data.length)
        return { data, size }
      } catch (e) {
        const status = (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode
        if (status === 404 || (e as Error).name === "NoSuchKey") return null
        // An empty object has no byte 0 to range over.
        if (status === 416) return { data: Buffer.alloc(0), size: 0 }
        throw e
      }
    },
    async put(key, data, contentType) {
      await client.send(new PutObjectCommand({ Bucket, Key: K(key), Body: data, ContentType: contentType }))
    },
    async putStream(key, data, size, contentType) {
      await client.send(new PutObjectCommand({ Bucket, Key: K(key), Body: data as import("node:stream").Readable, ContentLength: size, ContentType: contentType }))
    },
    async getBuffer(key) {
      try {
        const r = await client.send(new GetObjectCommand({ Bucket, Key: K(key) }))
        if (!r.Body) return null
        return Buffer.from(await r.Body.transformToByteArray())
      } catch (e) {
        const status = (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode
        if (status === 404 || (e as Error).name === "NoSuchKey") return null
        throw e
      }
    },
    async stream(key, range) {
      try {
        const cmd = new GetObjectCommand({
          Bucket,
          Key: K(key),
          ...(range ? { Range: range } : {}),
        })
        const r = await client.send(cmd)
        if (!r.Body) return null
        return {
          stream: r.Body as unknown as NodeJS.ReadableStream,
          contentLength: r.ContentLength,
          contentRange: r.ContentRange,
          contentType: r.ContentType || "video/mp4",
          acceptRanges: r.AcceptRanges || "bytes",
          statusCode: r.$metadata.httpStatusCode || (range ? 206 : 200),
        }
      } catch (e) {
        const status = (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode
        if (status === 404 || (e as Error).name === "NoSuchKey") return null
        throw e
      }
    },
  }
}
