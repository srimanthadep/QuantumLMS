import { randomUUID } from "node:crypto"
import { and, desc, eq, sql } from "drizzle-orm"
import type { FastifyInstance } from "fastify"
import { z } from "zod"
import type { AppContext } from "../../context.js"
import type { Tx } from "../../db/client.js"
import { faqs, support_chat_messages, support_chats, users } from "../../db/schema.js"
import { notFound } from "../../errors.js"
import { me, parse } from "../../http.js"
import { publishRealtime } from "../../reliability/realtime.js"
import { student360 } from "../admin/operations.js"
import { saveSupportSettings, supportSettings, supportSettingsSchema } from "./settings.js"

/** Tells every open support desk to reload its chat queue and counts. */
export const refreshDesk = (tx: Tx) => publishRealtime(tx, "support", "refresh", { refresh: true })

/** Live chat, agents, settings and the knowledge base (the FAQs learners see in their Help page). Staff only: the caller registers this inside the support scope. */
export async function deskRoutes(scope: FastifyInstance, ctx: AppContext) {
  const db = ctx.db
  const studentParam = (id: string) => parse(z.uuid(), id)

  /* ------------------------------- Live chat ------------------------------- */

  // One row per learner who chatted in the last 30 days: their latest message and whether an agent still owes a reply.
  scope.get("/api/support/chats", async () => {
    const rows = await db.execute(sql`
      select distinct on (m.student_id) m.student_id, m.body as last_message, m.sender as last_sender, m.agent_id as last_agent_id, m.created_at as last_at,
        u.full_name as name, u.email, u.avatar_url, coalesce(p.batch, '') as batch, c.resolved_at
      from lms.support_chat_messages m
      join lms.users u on u.id = m.student_id
      left join lms.profiles p on p.id = m.student_id
      left join lms.support_chats c on c.student_id = m.student_id
      where m.created_at > now() - interval '30 days'
      order by m.student_id, m.created_at desc, m.id desc`)
    const chats = (rows.rows as Record<string, unknown>[]).map((r) => ({
      student_id: String(r.student_id),
      name: String(r.name ?? ""),
      email: String(r.email ?? ""),
      avatar_url: (r.avatar_url as string | null) ?? null,
      batch: String(r.batch ?? ""),
      last_message: String(r.last_message ?? ""),
      last_at: r.last_at,
      // Resolved, waiting on an agent (the learner spoke last, or only the automatic reply answered), or answered.
      status: r.resolved_at ? "resolved" : r.last_sender === "student" || !r.last_agent_id ? "waiting" : "answered",
    }))
    chats.sort((a, b) => new Date(String(b.last_at)).getTime() - new Date(String(a.last_at)).getTime())
    return { chats: chats.slice(0, 200) }
  })

  scope.get<{ Params: { studentId: string } }>("/api/support/chats/:studentId", async (req) => {
    const id = studentParam(req.params.studentId)
    const rows = await db
      .select({ id: support_chat_messages.id, sender: support_chat_messages.sender, body: support_chat_messages.body, created_at: support_chat_messages.created_at, agent_name: users.full_name })
      .from(support_chat_messages)
      .leftJoin(users, eq(users.id, support_chat_messages.agent_id))
      .where(eq(support_chat_messages.student_id, id))
      .orderBy(desc(support_chat_messages.created_at), desc(support_chat_messages.id))
      .limit(200)
    return { messages: rows.reverse() }
  })

  scope.post<{ Params: { studentId: string } }>("/api/support/chats/:studentId", async (req) => {
    const u = me(req)
    const id = studentParam(req.params.studentId)
    const { body } = parse(z.object({ body: z.string().trim().min(1, "Write a message of up to 2,000 characters.").max(2000, "Write a message of up to 2,000 characters.") }), req.body)
    return db.transaction(async (tx) => {
      const [student] = await tx.select({ id: users.id }).from(users).where(and(eq(users.id, id), eq(users.role, "Student")))
      if (!student) throw notFound("Student not found.")
      const [row] = await tx.insert(support_chat_messages).values({ student_id: id, sender: "agent", body, agent_id: u.id }).returning()
      await tx.insert(support_chats).values({ student_id: id }).onConflictDoUpdate({ target: support_chats.student_id, set: { resolved_at: null, updated_at: new Date() } })
      await publishRealtime(tx, `chat:${id}`, "message", { id: String(row.id), text: row.body, sender: "agent", senderName: u.full_name })
      await refreshDesk(tx)
      return { message: { ...row, agent_name: u.full_name } }
    })
  })

  scope.post<{ Params: { studentId: string } }>("/api/support/chats/:studentId/resolve", async (req) => {
    const id = studentParam(req.params.studentId)
    return db.transaction(async (tx) => {
      const [any] = await tx.select({ id: support_chat_messages.id }).from(support_chat_messages).where(eq(support_chat_messages.student_id, id)).limit(1)
      if (!any) throw notFound("Chat not found.")
      const now = new Date()
      await tx.insert(support_chats).values({ student_id: id, resolved_at: now }).onConflictDoUpdate({ target: support_chats.student_id, set: { resolved_at: now, updated_at: now } })
      await publishRealtime(tx, `chat:${id}`, "resolved", { student_id: id })
      await refreshDesk(tx)
      return { ok: true }
    })
  })

  /* ---------------------------------- Agents --------------------------------- */

  // Everyone who works the desk: Support accounts, plus admins who have answered tickets or chats. Activity covers 30 days.
  scope.get("/api/support/agents", async () => {
    const rows = await db.execute(sql`
      select u.id, u.full_name as name, u.email, u.avatar_url, u.role, u.created_at,
        (select count(*) from lms.ticket_replies r where r.author_id = u.id and r.created_at > now() - interval '30 days')::int as ticket_replies,
        (select count(*) from lms.support_chat_messages m where m.agent_id = u.id and m.created_at > now() - interval '30 days')::int as chat_replies,
        (select count(distinct r.ticket_id) from lms.ticket_replies r join lms.support_tickets t on t.id = r.ticket_id
          where r.author_id = u.id and t.status in ('Resolved', 'Closed') and t.updated_at > now() - interval '30 days')::int as tickets_resolved,
        (select round(avg(extract(epoch from (f.first_at - t.created_at)) / 60))::int from lms.support_tickets t
          join lateral (select r.author_id, r.created_at as first_at from lms.ticket_replies r where r.ticket_id = t.id and r.author_role <> 'Student' order by r.created_at limit 1) f on true
          where f.author_id = u.id and t.created_at > now() - interval '30 days') as avg_first_response_minutes,
        greatest((select max(r.created_at) from lms.ticket_replies r where r.author_id = u.id), (select max(m.created_at) from lms.support_chat_messages m where m.agent_id = u.id)) as last_active_at
      from lms.users u
      where u.disabled_at is null and (u.role = 'Support'
        or (u.role in ('Admin', 'Super Admin') and (exists(select 1 from lms.ticket_replies r where r.author_id = u.id) or exists(select 1 from lms.support_chat_messages m where m.agent_id = u.id))))
      order by u.full_name`)
    return { agents: rows.rows }
  })

  /* --------------------------------- Settings -------------------------------- */

  scope.get("/api/support/settings", async () => ({ settings: await supportSettings(db) }))
  scope.put("/api/support/settings", async (req) => ({ settings: await saveSupportSettings(db, parse(supportSettingsSchema, req.body)) }))

  /* ------------------------------ Knowledge base ----------------------------- */

  // The categories learners filter by in their Help page.
  const faqInput = z.object({
    category: z.enum(["Getting Started", "Courses & Labs", "Submissions & Quizzes", "Attendance & Leaves", "Technical"]),
    question: z.string().trim().min(5).max(300),
    answer: z.string().trim().min(5).max(5000),
  })

  scope.get("/api/support/faqs", async () => {
    const rows = await db.execute(sql`
      select f.id, f.category, f.question, f.answer, f.link_target, f.link_label, f.position,
        count(v.faq_id) filter (where v.vote = 'up')::int as helpful, count(v.faq_id) filter (where v.vote = 'down')::int as not_helpful
      from lms.faqs f left join lms.faq_votes v on v.faq_id = f.id
      group by f.id order by f.position, f.id`)
    return { faqs: rows.rows }
  })

  scope.post("/api/support/faqs", async (req, reply) => {
    const b = parse(faqInput, req.body)
    const [{ next }] = await db.select({ next: sql<number>`coalesce(max(${faqs.position}), 0)::int + 1` }).from(faqs)
    const [row] = await db.insert(faqs).values({ id: `faq-${randomUUID()}`, ...b, position: next }).returning()
    reply.code(201)
    return { faq: { ...row, helpful: 0, not_helpful: 0 } }
  })

  scope.patch<{ Params: { id: string } }>("/api/support/faqs/:id", async (req) => {
    const b = parse(faqInput.partial(), req.body)
    const [row] = await db.update(faqs).set(b).where(eq(faqs.id, req.params.id)).returning()
    if (!row) throw notFound("Article not found.")
    return { faq: row }
  })

  scope.delete<{ Params: { id: string } }>("/api/support/faqs/:id", async (req) => {
    const [row] = await db.delete(faqs).where(eq(faqs.id, req.params.id)).returning({ id: faqs.id })
    if (!row) throw notFound("Article not found.")
    return { ok: true }
  })

  /* ------------------------------ Student profile ---------------------------- */

  // The same learner overview admins see, for answering tickets and chats.
  scope.get<{ Params: { id: string } }>("/api/support/students/:id/360", async (req) => student360(db, ctx.config.CAMPUS_TZ, studentParam(req.params.id)))
}
