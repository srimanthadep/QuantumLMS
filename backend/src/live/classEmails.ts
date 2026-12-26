import { createHash } from "node:crypto"
import { sql } from "drizzle-orm"
import type { AppContext } from "../context.js"
import { fmtLocal, zoneLabel } from "../lib/time.js"

export interface ClassDue { id: string; title: string; starts_at: Date; ends_at: Date; timezone: string; batch_name: string; course_title: string | null; teacher_name: string | null; join_before_minutes: number }
interface Recipient { id: string; email: string; full_name: string; role: string }
interface Email { from: string; to: string[]; subject: string; html: string; text: string }

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
/** Names go into the subject line, so they stay on one line. */
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim()

export function classEmail(s: ClassDue, to: Pick<Recipient, "email" | "full_name" | "role">, from: string, site: string): Email {
  const teaching = to.role !== "Student"
  const time = (at: Date) => new Intl.DateTimeFormat("en-US", { timeZone: s.timezone, hour: "numeric", minute: "2-digit" }).format(at)
  const zone = zoneLabel(s.starts_at, s.timezone)
  const title = oneLine(s.title), link = `${site}/live/${encodeURIComponent(s.id)}`
  const rows = ([
    ["Class", title],
    ["Batch", oneLine(s.batch_name)],
    ["Course", s.course_title],
    ["Teacher", s.teacher_name],
    ["Date", new Intl.DateTimeFormat("en-GB", { timeZone: s.timezone, weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(s.starts_at)],
    ["Time", `${time(s.starts_at)} – ${time(s.ends_at)} ${zone}`],
    ["Duration", `${Math.round((s.ends_at.getTime() - s.starts_at.getTime()) / 60_000)} minutes`],
    ["Doors open", `${time(new Date(s.starts_at.getTime() - s.join_before_minutes * 60_000))} ${zone}`],
  ] as [string, string | null][]).filter((r): r is [string, string] => Boolean(r[1]))
  const intro = teaching ? `Your class starts at ${time(s.starts_at)} ${zone}.` : `Your live class starts at ${time(s.starts_at)} ${zone}. Join it in the Quantum School live studio.`
  const action = teaching ? "Start the class" : "Join the class"
  const note = "Sign in with this email address if you're asked to. The link is for your account only."
  return {
    from, to: [to.email],
    subject: `Starts at ${time(s.starts_at)}: ${title} (${oneLine(s.batch_name)})`,
    text: [`Hi ${to.full_name},`, intro, rows.map(([k, v]) => `${k}: ${v}`).join("\n"), `${action}: ${link}`, note, "Quantum School of AI"].join("\n\n"),
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head><body style="margin:0;background:#fafafa;font-family:Arial,Helvetica,sans-serif;color:#0c0a09">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e7e5e4;border-radius:16px;overflow:hidden">
<tr><td style="padding:20px 28px;border-bottom:1px solid #e7e5e4"><img src="${escape(site)}/assets/logo.png" width="47" height="24" alt="" style="vertical-align:middle;border:0"><span style="margin-left:12px;vertical-align:middle;font-size:17px;font-weight:bold">Quantum School of AI</span></td></tr>
<tr><td style="padding:24px 28px;font-size:15px;line-height:1.6"><h1 style="margin:0 0 16px;font-size:22px;line-height:1.3">${escape(title)}</h1><p style="margin:0 0 6px">Hi ${escape(to.full_name)},</p><p style="margin:0 0 18px">${escape(intro)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px">${rows.map(([k, v]) => `<tr><td style="padding:8px 12px 8px 0;border-top:1px solid #f0eeec;color:#57534e;width:104px">${k}</td><td style="padding:8px 0;border-top:1px solid #f0eeec;font-weight:bold">${escape(v)}</td></tr>`).join("")}</table>
<p style="margin:24px 0"><a href="${escape(link)}" style="display:inline-block;background:#ff6900;background-image:linear-gradient(180deg,#ff8143,#ff6900);border:1px solid #de5a00;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 24px;border-radius:10px">${action}</a></p>
<p style="margin:0;font-size:13px;color:#57534e">${note}<br><a href="${escape(link)}" style="color:#d45000;word-break:break-all">${escape(link)}</a></p></td></tr>
</table></td></tr></table></body></html>`,
  }
}

/** False when Resend rejects the content (for example a malformed address); throws on anything worth retrying. */
async function send(ctx: AppContext, emails: Email[]) {
  const body = JSON.stringify(emails)
  const res = await fetch("https://api.resend.com/emails/batch", {
    method: "POST", signal: AbortSignal.timeout(10_000), body,
    // The same emails always carry the same key, so a retry after a lost reply can't send them twice.
    headers: { authorization: `Bearer ${ctx.config.RESEND_API_KEY}`, "content-type": "application/json", "user-agent": "quantum-lms/1.0", "idempotency-key": createHash("sha256").update(body).digest("hex") },
  })
  if (res.ok) return true
  if (res.status === 400 || res.status === 422) return false
  throw new Error(`Resend answered ${res.status}`)
}

/**
 * Emails everyone in the batch, and its teachers, SESSION_REMINDER_MINUTES before each class. Every sweep picks up whoever has no
 * row yet, so failures retry until the class starts and late admissions are covered. Rows live in the notification outbox, already closed.
 * shortcut: assumes one API instance sweeps, add an advisory lock when running several.
 */
export async function classEmailSweep(ctx: AppContext) {
  if (!ctx.config.RESEND_API_KEY) return 0
  const due = await ctx.db.execute(sql`select s.id,s.batch_id,s.title,s.starts_at,s.ends_at,s.timezone,b.name as batch_name,c.title as course_title,t.full_name as teacher_name,b.join_before_minutes
    from lms.live_sessions s join lms.cohort_batches b on b.id=s.batch_id left join lms.courses c on c.id=b.course_id left join lms.users t on t.id=s.teacher_id
    where s.status='Scheduled' and s.starts_at>now() and s.starts_at<=now()+${ctx.config.SESSION_REMINDER_MINUTES}*interval '1 minute' order by s.starts_at`)
  let sent = 0, failure: unknown
  for (const row of due.rows) {
    const s = { ...row, starts_at: new Date(row.starts_at as string), ends_at: new Date(row.ends_at as string) } as ClassDue & { batch_id: string }
    // The start time is part of the key: a class moved to a new time is announced again.
    const key = `session-email:${s.id}:${s.starts_at.toISOString()}:`
    const record = (people: Recipient[], ok: boolean) => ctx.db.execute(sql`insert into lms.notification_outbox (event_key,recipient_id,kind,title,message,attempts,delivered_at,skipped_at,last_error)
      select ${key}::text||x,x::uuid,'email',${s.title}::text,${`Class reminder for ${fmtLocal(s.starts_at, s.timezone)}`}::text,1,case when ${ok}::boolean then now() end,case when not ${ok}::boolean then now() end,case when not ${ok}::boolean then 'Address rejected' end
      from jsonb_array_elements_text(${JSON.stringify(people.map((p) => p.id))}::jsonb) x on conflict (event_key) do nothing`)
    try {
      for (;;) {
        const people = (await ctx.db.execute(sql`select u.id,u.email,u.full_name,u.role from lms.users u
          where u.disabled_at is null and (u.id in (select student_id from lms.batch_registrations where batch_id=${s.batch_id} and state='confirmed')
            or u.id in (select teacher_id from lms.batch_teachers where batch_id=${s.batch_id}))
          and not exists (select 1 from lms.notification_outbox o where o.event_key=${key}::text||u.id) order by u.id limit 100`)).rows as unknown as Recipient[]
        if (!people.length) break
        const email = (p: Recipient) => classEmail(s, p, ctx.config.EMAIL_FROM, ctx.config.corsOrigins[0])
        if (await send(ctx, people.map(email))) { await record(people, true); sent += people.length; continue }
        // One bad address rejects the whole request, so send one by one and skip only the bad ones.
        for (const p of people) { const ok = await send(ctx, [email(p)]); await record([p], ok); if (ok) sent++ }
      }
    } catch (e) { failure = e }
  }
  if (failure) throw failure
  return sent
}
