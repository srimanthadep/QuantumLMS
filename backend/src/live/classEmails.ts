import { sql } from "drizzle-orm"
import type { AppContext } from "../context.js"
import { MEETING_JOIN_MINUTES } from "./access.js"
import { emailPage, oneLine, sendEmails, type Email } from "../lib/email.js"
import { fmtLocal, zoneLabel } from "../lib/time.js"

export interface ClassDue { id: string; title: string; starts_at: Date; ends_at: Date; timezone: string; batch_name: string | null; course_title: string | null; teacher_name: string | null; join_before_minutes: number }
interface Recipient { id: string; email: string; full_name: string; role: string }

/** The reminder before a class, or with `invite` the invitation to a class an administrator set up on the Live classes page. */
export function classEmail(s: ClassDue, to: Pick<Recipient, "email" | "full_name" | "role">, from: string, site: string, invite = false): Email {
  const teaching = to.role !== "Student"
  const time = (at: Date) => new Intl.DateTimeFormat("en-US", { timeZone: s.timezone, hour: "numeric", minute: "2-digit" }).format(at)
  const zone = zoneLabel(s.starts_at, s.timezone)
  const title = oneLine(s.title), link = `${site}/live/${encodeURIComponent(s.id)}`
  const rows = ([
    ["Class", title],
    ["Batch", s.batch_name && oneLine(s.batch_name)],
    ["Course", s.course_title],
    ["Teacher", s.teacher_name],
    ["Date", new Intl.DateTimeFormat("en-GB", { timeZone: s.timezone, weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(s.starts_at)],
    ["Time", `${time(s.starts_at)} – ${time(s.ends_at)} ${zone}`],
    ["Duration", `${Math.round((s.ends_at.getTime() - s.starts_at.getTime()) / 60_000)} minutes`],
    ["Doors open", `${time(new Date(s.starts_at.getTime() - s.join_before_minutes * 60_000))} ${zone}`],
  ] as [string, string | null][]).filter((r): r is [string, string] => Boolean(r[1]))
  const day = new Intl.DateTimeFormat("en-GB", { timeZone: s.timezone, weekday: "short", day: "numeric", month: "short" }).format(s.starts_at)
  const intro = invite
    ? `You're invited to a live class on ${day} at ${time(s.starts_at)} ${zone}.`
    : teaching ? `Your class starts at ${time(s.starts_at)} ${zone}.` : `Your live class starts at ${time(s.starts_at)} ${zone}. Join it in the Quantum School live studio.`
  return {
    from, to: [to.email],
    subject: invite ? `Live class: ${title}, ${day} at ${time(s.starts_at)} ${zone}` : `Starts at ${time(s.starts_at)}: ${title}${s.batch_name ? ` (${oneLine(s.batch_name)})` : ""}`,
    ...emailPage({ site, title, name: to.full_name, intro, rows, action: teaching ? "Start the class" : "Join the class", link,
      note: "Sign in to your own account if you're asked to. The link only works for people invited to this class." }),
  }
}

/**
 * Emails everyone in the batch (or invited to a batch-less class) and its teachers SESSION_REMINDER_MINUTES before each class, and
 * invitations as soon as people are added to a batch-less class. Every sweep picks up whoever has no
 * row yet, so failures retry until the class starts and late admissions are covered. Rows live in the notification outbox, already closed.
 * shortcut: assumes one API instance sweeps, add an advisory lock when running several.
 */
export async function classEmailSweep(ctx: AppContext) {
  if (!ctx.config.RESEND_API_KEY) return 0
  const due = await ctx.db.execute(sql`select k.invite,s.id,s.batch_id,s.title,s.starts_at,s.ends_at,s.timezone,b.name as batch_name,c.title as course_title,t.full_name as teacher_name,coalesce(b.join_before_minutes,${MEETING_JOIN_MINUTES}) as join_before_minutes
    from lms.live_sessions s cross join (values (false),(true)) k(invite) left join lms.cohort_batches b on b.id=s.batch_id left join lms.courses c on c.id=b.course_id left join lms.users t on t.id=s.teacher_id
    where case when k.invite then s.batch_id is null and s.status in ('Scheduled','Live') and s.ends_at>now()
      else s.status='Scheduled' and s.starts_at>now() and s.starts_at<=now()+${ctx.config.SESSION_REMINDER_MINUTES}*interval '1 minute' end order by s.starts_at`)
  let sent = 0, failure: unknown
  for (const row of due.rows) {
    const s = { ...row, starts_at: new Date(row.starts_at as string), ends_at: new Date(row.ends_at as string) } as ClassDue & { batch_id: string | null; invite: boolean }
    // The start time is part of the key: a class moved to a new time is announced again.
    const key = `session-${s.invite ? "invite" : "email"}:${s.id}:${s.starts_at.toISOString()}:`
    const record = (people: Recipient[], ok: boolean) => ctx.db.execute(sql`insert into lms.notification_outbox (event_key,recipient_id,kind,title,message,attempts,delivered_at,skipped_at,last_error)
      select ${key}::text||x,x::uuid,'email',${s.title}::text,${`Class ${s.invite ? "invitation" : "reminder"} for ${fmtLocal(s.starts_at, s.timezone)}`}::text,1,case when ${ok}::boolean then now() end,case when not ${ok}::boolean then now() end,case when not ${ok}::boolean then 'Address rejected' end
      from jsonb_array_elements_text(${JSON.stringify(people.map((p) => p.id))}::jsonb) x on conflict (event_key) do nothing`)
    try {
      for (;;) {
        const people = (await ctx.db.execute(sql`select u.id,u.email,u.full_name,u.role from lms.users u
          where u.disabled_at is null and (u.id in (select student_id from lms.batch_registrations where batch_id=${s.batch_id} and state='confirmed')
            or u.id in (select teacher_id from lms.batch_teachers where batch_id=${s.batch_id})
            -- No reminder for someone whose invitation went out less than an hour before the class.
            or u.id in (select user_id from lms.session_invites where session_id=${s.id} and (${s.invite}::boolean or created_at<=${s.starts_at.toISOString()}::timestamptz-interval '1 hour')))
          and not exists (select 1 from lms.notification_outbox o where o.event_key=${key}::text||u.id) order by u.id limit 100`)).rows as unknown as Recipient[]
        if (!people.length) break
        const email = (p: Recipient) => classEmail(s, p, ctx.config.EMAIL_FROM, ctx.config.corsOrigins[0], s.invite)
        if (await sendEmails(ctx, people.map(email))) { await record(people, true); sent += people.length; continue }
        // One bad address rejects the whole request, so send one by one and skip only the bad ones.
        for (const p of people) { const ok = await sendEmails(ctx, [email(p)]); await record([p], ok); if (ok) sent++ }
      }
    } catch (e) { failure = e }
  }
  if (failure) throw failure
  return sent
}
