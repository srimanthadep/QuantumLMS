import { asc, desc, eq, inArray, sql } from "drizzle-orm"
import type { FastifyInstance } from "fastify"
import { z } from "zod"
import type { AppContext } from "../../context.js"
import type { Tx } from "../../db/client.js"
import { faq_votes, faqs, support_chat_messages, support_chats, support_tickets, ticket_number_seq, ticket_replies } from "../../db/schema.js"
import { badRequest, conflict, notFound } from "../../errors.js"
import { refreshDesk } from "../support/desk.js"
import { deskOpen, supportSettings } from "../support/settings.js"
import { me, parse } from "../../http.js"
import { notify } from "./notify.js"
import { ownObject } from "./shared.js"
import { publishRealtime } from "../../reliability/realtime.js"

async function ownTicket(tx: Tx, studentId: string, id: string) {
  const r = await tx.execute(sql`select * from lms.support_tickets where id = ${id} and student_id = ${studentId}::uuid for update`)
  const t = r.rows[0] as (typeof support_tickets.$inferSelect) | undefined
  if (!t) throw notFound("Ticket not found.")
  return t
}

/**
 * Raising and following your own tickets, for students and teachers. support_tickets.student_id is whoever raised the
 * ticket, and their messages are stored with the "Student" role, which the desk reads as "from the requester".
 */
export async function ticketRoutes(app: FastifyInstance, ctx: AppContext, base: string) {
  const db = ctx.db

  const attachment = { attachment_key: z.string().max(400).nullish(), attachment_name: z.string().max(400).nullish(), attachment_size: z.string().max(40).nullish() }

  app.post(`${base}/tickets`, { config: { rateLimit: { max: 10, timeWindow: "1 hour" } } }, async (req) => {
    const s = me(req)
    const b = parse(
      z.object({
        category: z.string().trim().max(80).default("Other"),
        subject: z.string().trim().min(8, "Summarise the issue in at least 8 characters.").max(200),
        description: z.string().trim().min(20, "Describe what happened in at least 20 characters.").max(5000),
        priority: z.enum(["Low", "Medium", "High", "Urgent"], { message: "Choose a priority." }),
        ...attachment,
      }),
      req.body,
    )
    const key = await ownObject(ctx, s, "ticket-attachments", b.attachment_key)
    const name = key ? (b.attachment_name ?? "").slice(0, 200) || null : null
    const size = key ? (b.attachment_size ?? "").slice(0, 40) || null : null
    return db.transaction(async (tx) => {
      const [{ n }] = (await tx.execute(sql`select nextval(${sql.raw(`'lms.${ticket_number_seq.seqName}'`)}) as n`)).rows as { n: string }[]
      const [ticket] = await tx
        .insert(support_tickets)
        .values({ id: `TKT-${n}`, student_id: s.id, category: b.category.length >= 2 ? b.category : "Other", subject: b.subject, description: b.description, priority: b.priority, attachment_name: name, attachment_size: size, attachment_path: key })
        .returning()
      // The description opens the conversation, as the first message from the student.
      const [firstReply] = await tx
        .insert(ticket_replies)
        .values({ ticket_id: ticket.id, author_id: s.id, author_name: s.full_name, author_role: "Student", author_avatar: s.avatar_url, content: ticket.description, attachment_name: name, attachment_path: key })
        .returning()
      await notify(tx, s.id, "system", `Ticket ${ticket.id} created`, `${ticket.subject}. We'll reply soon.`, "support")
      return { ticket, replies: [firstReply] }
    })
  })

  // A reply on a resolved or closed ticket reopens it.
  app.post<{ Params: { id: string } }>(`${base}/tickets/:id/replies`, async (req) => {
    const s = me(req)
    const b = parse(z.object({ content: z.string().trim().min(1, "Write a reply of up to 5,000 characters.").max(5000, "Write a reply of up to 5,000 characters."), ...attachment }), req.body)
    const key = await ownObject(ctx, s, "ticket-attachments", b.attachment_key)
    return db.transaction(async (tx) => {
      const t = await ownTicket(tx, s.id, req.params.id)
      const [reply] = await tx
        .insert(ticket_replies)
        .values({ ticket_id: t.id, author_id: s.id, author_name: s.full_name, author_role: "Student", author_avatar: s.avatar_url, content: b.content, attachment_name: key ? (b.attachment_name ?? "").slice(0, 200) || null : null, attachment_path: key })
        .returning()
      await tx
        .update(support_tickets)
        .set({ status: sql`case when ${support_tickets.status} in ('Resolved', 'Closed') then 'Open' else ${support_tickets.status} end`, last_update_by: "You", updated_at: new Date() })
        .where(eq(support_tickets.id, t.id))
      return reply
    })
  })

  // Requesters can mark their ticket resolved, or reopen a resolved or closed one. Staff statuses are not theirs to set.
  app.patch<{ Params: { id: string } }>(`${base}/tickets/:id`, async (req) => {
    const s = me(req)
    const { status } = parse(z.object({ status: z.enum(["Open", "In Progress", "Resolved", "Closed"]) }), req.body)
    return db.transaction(async (tx) => {
      const t = await ownTicket(tx, s.id, req.params.id)
      const allowed = (status === "Resolved" && ["Open", "In Progress"].includes(t.status)) || (status === "Open" && ["Resolved", "Closed"].includes(t.status))
      if (allowed) {
        const [row] = await tx.update(support_tickets).set({ status, last_update_by: "You", updated_at: new Date() }).where(eq(support_tickets.id, t.id)).returning()
        return row
      }
      if (status !== t.status) throw badRequest(`A ${t.status.toLowerCase()} ticket can't be set to ${status.toLowerCase()}.`)
      return t
    })
  })
}

export async function supportRoutes(app: FastifyInstance, ctx: AppContext) {
  const db = ctx.db

  app.get("/api/student/support", async (req) => {
    const s = me(req)
    const studentTicketIds = db.select({ id: support_tickets.id }).from(support_tickets).where(eq(support_tickets.student_id, s.id))
    const [faqRows, votes, tickets, replies, settings] = await Promise.all([
      db.select().from(faqs).orderBy(asc(faqs.position)),
      db.select({ faq_id: faq_votes.faq_id, vote: faq_votes.vote }).from(faq_votes).where(eq(faq_votes.student_id, s.id)),
      db.select().from(support_tickets).where(eq(support_tickets.student_id, s.id)).orderBy(desc(support_tickets.created_at)),
      db.select().from(ticket_replies).where(inArray(ticket_replies.ticket_id, studentTicketIds)).orderBy(asc(ticket_replies.created_at)),
      supportSettings(db),
    ])
    const chat = { enabled: settings.live_chat_enabled, open: deskOpen(settings), desk_name: settings.desk_name, hours: `${settings.opens_at}–${settings.closes_at} (${settings.timezone})`, contact_email: settings.contact_email }
    return { faqs: faqRows, votes, tickets, replies, chat }
  })

  app.put<{ Params: { id: string } }>("/api/student/faqs/:id/vote", async (req) => {
    const s = me(req)
    const { vote } = parse(z.object({ vote: z.enum(["up", "down"]) }), req.body)
    const f = await db.query.faqs.findFirst({ where: eq(faqs.id, req.params.id) })
    if (!f) throw notFound("Question not found.")
    await db.insert(faq_votes).values({ student_id: s.id, faq_id: f.id, vote }).onConflictDoUpdate({ target: [faq_votes.student_id, faq_votes.faq_id], set: { vote } })
    return { vote }
  })

  await ticketRoutes(app, ctx, "/api/student/support")

  /* --------------------------------- Live chat -------------------------------- */
  app.get("/api/student/support/chat", async (req) =>
    db.select().from(support_chat_messages).where(eq(support_chat_messages.student_id, me(req).id)).orderBy(asc(support_chat_messages.created_at), asc(support_chat_messages.id)).limit(200),
  )

  app.post("/api/student/support/chat", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req) => {
    const s = me(req)
    const { body } = parse(z.object({ body: z.string().trim().min(1, "Write a message of up to 2,000 characters.").max(2000, "Write a message of up to 2,000 characters.") }), req.body)
    const settings = await supportSettings(db)
    if (!settings.live_chat_enabled) throw conflict("Live chat is off right now. Please open a support ticket instead.")
    return db.transaction(async (tx) => {
      // A new conversation (none in the last 30 minutes, or the last one was resolved) gets the desk's automatic welcome or after-hours reply.
      const [last] = await tx.select({ at: support_chat_messages.created_at }).from(support_chat_messages).where(eq(support_chat_messages.student_id, s.id)).orderBy(desc(support_chat_messages.created_at)).limit(1)
      const [state] = await tx.select().from(support_chats).where(eq(support_chats.student_id, s.id))
      const fresh = !last || Date.now() - last.at.getTime() > 30 * 60_000 || Boolean(state?.resolved_at)
      const auto = (deskOpen(settings) ? settings.welcome_message : settings.away_message).replaceAll("{student_name}", s.full_name.split(" ")[0] || s.full_name).trim()
      const rows = await tx.insert(support_chat_messages).values([
        { student_id: s.id, sender: "student", body },
        ...(fresh && auto ? [{ student_id: s.id, sender: "agent", body: auto }] : []),
      ]).returning()
      await tx.insert(support_chats).values({ student_id: s.id }).onConflictDoUpdate({ target: support_chats.student_id, set: { resolved_at: null, updated_at: new Date() } })
      for (const row of rows) await publishRealtime(tx, `chat:${s.id}`, "message", { id: String(row.id), text: row.body, sender: row.sender, senderName: row.sender === "student" ? s.full_name : settings.desk_name })
      await refreshDesk(tx)
      return rows
    })
  })
}
