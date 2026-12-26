import { eq } from "drizzle-orm"
import type { AuthUser } from "../../auth/users.js"
import type { AppContext } from "../../context.js"
import type { Tx } from "../../db/client.js"
import { profiles, users } from "../../db/schema.js"
import { badRequest, notFound } from "../../errors.js"
import { verifyUpload } from "../../storage/uploads.js"
import { keyOwner, type Bucket } from "../../storage/storage.js"

/** The student profile the pages read: account fields (name, email, photo) merged with the student details. */
export async function studentProfile(tx: Tx, id: string) {
  const [row] = await tx
    .select({ u: users, p: profiles })
    .from(profiles)
    .innerJoin(users, eq(users.id, profiles.id))
    .where(eq(profiles.id, id))
    .limit(1)
  if (!row) throw notFound("Your student profile wasn't found.")
  const { u, p } = row
  return {
    ...p,
    email: u.email,
    full_name: u.full_name,
    avatar_url: u.avatar_url,
    is_demo: u.is_demo,
    created_at: u.created_at,
    updated_at: p.updated_at > u.updated_at ? p.updated_at : u.updated_at,
  }
}

/**
 * A storage key the student sends back after uploading: it must sit in their own folder of the given bucket and the
 * object must exist. Returns the key, or null when none was sent.
 */
export async function ownObject(ctx: AppContext, user: AuthUser, bucket: Bucket, key: string | null | undefined): Promise<string | null> {
  if (!key) return null
  const o = keyOwner(key)
  if (!o || o.bucket !== bucket || o.owner !== user.id || !(await ctx.storage.head(key))) {
    throw badRequest("The attached file was not found. Upload it again.", "missing_file")
  }
  return verifyUpload(ctx, user.id, key, bucket)
}

/** The photo a student sets must be one they uploaded themselves. */
export const ownPhoto = (ctx: AppContext, user: AuthUser, url: string) => {
  if (!url.startsWith(`/api/files/avatars/${user.id}/`)) throw badRequest("Upload the photo again.", "photo")
  return ownObject(ctx, user, "avatars", url.replace(/^\/api\/files\//, ""))
}

/** Saves "98765 43210" as +919876543210. Numbers from other countries need their country code. */
export function phoneNumber(input: string): string {
  const digits = input.replace(/[\s().-]/g, "").replace(/^00/, "+")
  const indian = /^(?:\+?91|0)?([6-9]\d{9})$/.exec(digits)
  if (indian) return `+91${indian[1]}`
  if (!/^\+(?!91)[1-9]\d{7,14}$/.test(digits)) throw badRequest("Enter a 10-digit mobile number. Add the country code if it isn't Indian.", "phone")
  return digits
}

/** Learners give the school a photo and phone number before they can use the portal. */
export async function needsSetup(db: Tx | AppContext["db"], user: AuthUser): Promise<boolean> {
  if (user.role !== "Student" || user.is_demo) return false
  if (!user.avatar_url) return true
  const [row] = await db.select({ phone: profiles.phone }).from(profiles).where(eq(profiles.id, user.id))
  return !row?.phone
}

export const trimmed = (s: string | null | undefined) => {
  const v = (s ?? "").trim()
  return v.length ? v : null
}
