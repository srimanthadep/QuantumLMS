import { createHash } from "node:crypto"
import type { AppContext } from "../context.js"

export interface Email { from: string; to: string[]; subject: string; html: string; text: string }

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
/** Names go into the subject line, so they stay on one line. */
export const oneLine = (s: string) => s.replace(/\s+/g, " ").trim()

/** The school's email layout: logo, a short table of details and one button. */
export function emailPage(p: { site: string; title: string; name: string; intro: string; rows: [string, string][]; action: string; link: string; note: string }): Pick<Email, "html" | "text"> {
  return {
    text: [`Hi ${p.name},`, p.intro, p.rows.map(([k, v]) => `${k}: ${v}`).join("\n"), `${p.action}: ${p.link}`, p.note, "Quantum School of AI"].join("\n\n"),
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head><body style="margin:0;background:#fafafa;font-family:Arial,Helvetica,sans-serif;color:#0c0a09">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e7e5e4;border-radius:16px;overflow:hidden">
<tr><td style="padding:20px 28px;border-bottom:1px solid #e7e5e4"><img src="${escape(p.site)}/assets/logo.png" width="47" height="24" alt="" style="vertical-align:middle;border:0"><span style="margin-left:12px;vertical-align:middle;font-size:17px;font-weight:bold">Quantum School of AI</span></td></tr>
<tr><td style="padding:24px 28px;font-size:15px;line-height:1.6"><h1 style="margin:0 0 16px;font-size:22px;line-height:1.3">${escape(p.title)}</h1><p style="margin:0 0 6px">Hi ${escape(p.name)},</p><p style="margin:0 0 18px">${escape(p.intro)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px">${p.rows.map(([k, v]) => `<tr><td style="padding:8px 12px 8px 0;border-top:1px solid #f0eeec;color:#57534e;width:104px">${escape(k)}</td><td style="padding:8px 0;border-top:1px solid #f0eeec;font-weight:bold">${escape(v)}</td></tr>`).join("")}</table>
<p style="margin:24px 0"><a href="${escape(p.link)}" style="display:inline-block;background:#ff6900;background-image:linear-gradient(180deg,#ff8143,#ff6900);border:1px solid #de5a00;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 24px;border-radius:10px">${escape(p.action)}</a></p>
<p style="margin:0;font-size:13px;color:#57534e">${escape(p.note)}<br><a href="${escape(p.link)}" style="color:#d45000;word-break:break-all">${escape(p.link)}</a></p></td></tr>
</table></td></tr></table></body></html>`,
  }
}

/** False when Resend rejects the content (for example a malformed address); throws on anything worth retrying. */
export async function sendEmails(ctx: AppContext, emails: Email[]) {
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
