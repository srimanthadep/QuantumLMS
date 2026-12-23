import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm"
import type { FastifyInstance } from "fastify"
import { z } from "zod"
import type { AppContext } from "../../context.js"
import type { Tx } from "../../db/client.js"
import { audit_events, cohort_batches, profiles, support_tickets, ticket_number_seq, ticket_replies, users } from "../../db/schema.js"
import { badRequest, notFound } from "../../errors.js"
import { authenticate, me, parse } from "../../http.js"
import type { AuthUser } from "../../auth/users.js"
import { notify } from "../student/notify.js"
import { publishRealtime } from "../../reliability/realtime.js"
import { deskRoutes } from "./desk.js"
import { supportSettings } from "./settings.js"

export interface TicketStudentInfo {
  id: string
  full_name: string
  email: string
  avatar_url: string | null
  batch: string
  roll_number: string
  program: string
}

async function loadTicketWithDetails(tx: Tx, ticketId: string) {
  const cleanId = ticketId.replace(/^#/, "").trim()
  const upperId = cleanId.toUpperCase()
  const [rowsRes, replies] = await Promise.all([
    tx.execute(sql`
      select
        t.id, t.student_id, t.category, t.subject, t.description, t.priority, t.status,
        t.attachment_name, t.attachment_size, t.attachment_path, t.resolution_notes,
        t.last_update_by, t.created_at, t.updated_at,
        u.full_name as student_name, u.email as student_email, u.avatar_url as student_avatar,
        case when u.role = 'Student' then coalesce(p.batch, '') else u.role end as student_batch,
        coalesce(p.roll_number, '') as roll_number,
        coalesce(p.program, '') as student_program
      from lms.support_tickets t
      join lms.users u on u.id = t.student_id
      left join lms.profiles p on p.id = t.student_id
      where t.id = ${cleanId} or t.id = ${upperId}
      limit 1
    `),
    tx
      .select()
      .from(ticket_replies)
      .where(sql`${ticket_replies.ticket_id} = ${cleanId} or ${ticket_replies.ticket_id} = ${upperId}`)
      .orderBy(asc(ticket_replies.created_at)),
  ])
  const rows = rowsRes.rows as any[]

  if (!rows.length) throw notFound("Ticket not found.")
  const row = rows[0]

  const ticket = {
    id: row.id,
    student_id: row.student_id,
    category: row.category,
    subject: row.subject,
    description: row.description,
    priority: row.priority,
    status: row.status,
    attachment_name: row.attachment_name,
    attachment_size: row.attachment_size,
    attachment_path: row.attachment_path,
    resolution_notes: row.resolution_notes,
    last_update_by: row.last_update_by,
    created_at: row.created_at,
    updated_at: row.updated_at,
  }

  const student: TicketStudentInfo = {
    id: row.student_id,
    full_name: row.student_name,
    email: row.student_email,
    avatar_url: row.student_avatar,
    batch: row.student_batch,
    roll_number: row.roll_number,
    program: row.student_program,
  }

  return { ticket, replies, student }
}

export async function supportModule(app: FastifyInstance, ctx: AppContext) {
  const db = ctx.db

  await app.register(async (scope) => {
    // Only Support, Admin, and Super Admin can access the support desk endpoints
    scope.addHook("preHandler", authenticate(ctx, ["Support", "Admin", "Super Admin"]))
    await deskRoutes(scope, ctx)

    // Student picker for staff-created tickets: up to 20 students whose name or email contains q.
    scope.get("/api/support/students", async (req) => {
      const { q } = parse(z.object({ q: z.string().trim().max(120).default("") }), req.query)
      const like = `%${q.toLowerCase().replace(/[\\%_]/g, "\\$&")}%`
      const students = await db
        .select({ id: users.id, full_name: users.full_name, email: users.email })
        .from(users)
        .innerJoin(profiles, eq(profiles.id, users.id))
        .where(and(eq(users.role, "Student"), sql`${users.disabled_at} is null`, sql`(lower(${users.full_name}) like ${like} or lower(${users.email}) like ${like})`))
        .orderBy(asc(users.full_name))
        .limit(20)
      return { students }
    })

    // The 200 newest tickets with joined student profiles & replies
    scope.get("/api/support/tickets", async () => {
      const rowsRes = await db.execute(sql`
          select
            t.id, t.student_id, t.category, t.subject, t.description, t.priority, t.status,
            t.attachment_name, t.attachment_size, t.attachment_path, t.resolution_notes,
            t.last_update_by, t.created_at, t.updated_at,
            u.full_name as student_name, u.email as student_email, u.avatar_url as student_avatar,
            case when u.role = 'Student' then coalesce(p.batch, '') else u.role end as student_batch,
            coalesce(p.roll_number, '') as roll_number,
            coalesce(p.program, '') as student_program
          from lms.support_tickets t
          join lms.users u on u.id = t.student_id
          left join lms.profiles p on p.id = t.student_id
          order by t.created_at desc
          limit 200
        `)
      const rows = rowsRes.rows as any[]
      const allReplies = await db.select().from(ticket_replies).where(inArray(ticket_replies.ticket_id, rows.map((r) => String(r.id)))).orderBy(asc(ticket_replies.created_at))

      const repliesByTicket = new Map<string, typeof allReplies>()
      for (const reply of allReplies) {
        const list = repliesByTicket.get(reply.ticket_id) ?? []
        list.push(reply)
        repliesByTicket.set(reply.ticket_id, list)
      }

      const tickets = rows.map((row) => ({
        id: row.id,
        student_id: row.student_id,
        category: row.category,
        subject: row.subject,
        description: row.description,
        priority: row.priority,
        status: row.status,
        attachment_name: row.attachment_name,
        attachment_size: row.attachment_size,
        attachment_path: row.attachment_path,
        resolution_notes: row.resolution_notes,
        last_update_by: row.last_update_by,
        created_at: row.created_at,
        updated_at: row.updated_at,
        student: {
          id: row.student_id,
          full_name: row.student_name,
          email: row.student_email,
          avatar_url: row.student_avatar,
          batch: row.student_batch,
          roll_number: row.roll_number,
          program: row.student_program,
        },
        replies: repliesByTicket.get(row.id) ?? [],
      }))

      return { tickets }
    })

    // Fetch single ticket with replies and student profile
    scope.get<{ Params: { id: string } }>("/api/support/tickets/:id", async (req) => {
      return loadTicketWithDetails(db, req.params.id)
    })

    // Update ticket status, priority and resolution notes; the updater is always the signed-in user.
    scope.patch<{ Params: { id: string } }>("/api/support/tickets/:id", async (req) => {
      const u = me(req)
      const cleanId = req.params.id.replace(/^#/, "").trim()
      const b = parse(
        z.object({
          status: z.enum(["Open", "In Progress", "Resolved", "Closed"]).optional(),
          priority: z.enum(["Low", "Medium", "High", "Urgent"]).optional(),
          resolution_notes: z.string().max(5000).nullable().optional(),
        }),
        req.body,
      )

      return db.transaction(async (tx) => {
        const upperId = cleanId.toUpperCase()
        const lockRes = await tx.execute(
          sql`select * from lms.support_tickets where id = ${cleanId} or id = ${upperId} for update`,
        )
        const t = lockRes.rows[0] as (typeof support_tickets.$inferSelect) | undefined
        if (!t) throw notFound("Ticket not found.")

        const nextStatus = b.status ?? t.status
        const nextPriority = b.priority ?? t.priority
        const nextNotes = b.resolution_notes !== undefined ? b.resolution_notes : t.resolution_notes
        const nextUpdater = u.full_name
        const now = new Date()

        await tx
          .update(support_tickets)
          .set({
            status: nextStatus,
            priority: nextPriority,
            resolution_notes: nextNotes,
            last_update_by: nextUpdater,
            updated_at: now,
          })
          .where(eq(support_tickets.id, t.id))

        // If resolution notes are added or updated, record them as a reply from support
        if (b.resolution_notes && b.resolution_notes.trim() !== (t.resolution_notes || "").trim()) {
          await tx.insert(ticket_replies).values({
            ticket_id: t.id,
            author_id: null,
            author_name: u.full_name,
            author_role: "Support Team",
            author_avatar: u.avatar_url,
            content: `[Resolution Note]: ${b.resolution_notes.trim()}`,
          })
        }

        // Notify student if status changed
        if (b.status && b.status !== t.status) {
          await notify(
            tx,
            t.student_id,
            "system",
            `Ticket ${t.id} updated`,
            `Status was updated to ${b.status} by ${nextUpdater}.`,
            "support",
          )
          await publishRealtime(tx,"notifications", "ticket-status", {
            ticketId: t.id,
            status: b.status,
            updatedBy: nextUpdater,
          })
          await publishRealtime(tx,`chat:${t.id}`, "status-update", {
            ticketId: t.id,
            status: b.status,
            updatedBy: nextUpdater,
          })
        }

        return loadTicketWithDetails(tx, t.id)
      })
    })

    // Add support reply
    /** Adds the desk's message to a locked ticket and tells the requester. */
    const replyAsDesk = async (tx: Tx, u: AuthUser, id: string, b: { content: string; attachment_name?: string | null; attachment_path?: string | null }) => {
        const cleanId = id.replace(/^#/, "").trim()
        const upperId = cleanId.toUpperCase()
        const lockRes = await tx.execute(
          sql`select * from lms.support_tickets where id = ${cleanId} or id = ${upperId} for update`,
        )
        const t = lockRes.rows[0] as (typeof support_tickets.$inferSelect) | undefined
        if (!t) throw notFound("Ticket not found.")

        const [reply] = await tx
          .insert(ticket_replies)
          .values({
            ticket_id: t.id,
            author_id: null,
            author_name: u.full_name,
            author_role: "Support Team",
            author_avatar: u.avatar_url,
            content: b.content,
            attachment_name: (b.attachment_name ?? "").slice(0, 200) || null,
            attachment_path: b.attachment_path || null,
          })
          .returning()

        await tx
          .update(support_tickets)
          .set({
            last_update_by: u.full_name,
            updated_at: new Date(),
          })
          .where(eq(support_tickets.id, t.id))

        await notify(
          tx,
          t.student_id,
          "system",
          `Support replied to ${t.id}`,
          `${u.full_name}: ${b.content.slice(0, 100)}`,
          "support",
        )

        await publishRealtime(tx,`chat:${t.id}`, "message", {
          id: String(reply.id),
          text: reply.content,
          sender: "agent",
          senderName: u.full_name,
          time: new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: ctx.config.CAMPUS_TZ }),
        }, {
          id: u.id,
          name: u.full_name,
          role: "Support",
        })

        return { reply, ticket: t }
    }

    scope.post<{ Params: { id: string } }>("/api/support/tickets/:id/replies", async (req) => {
      const b = parse(
        z.object({
          content: z.string().trim().min(1, "Write a reply of up to 5,000 characters.").max(5000),
          attachment_name: z.string().max(400).nullish(),
          attachment_path: z.string().max(400).nullish(),
        }),
        req.body,
      )
      return db.transaction(async (tx) => (await replyAsDesk(tx, me(req), req.params.id, b)).reply)
    })

    // Where the requester is now, and the open batches they could move to.
    scope.get<{ Params: { id: string } }>("/api/support/tickets/:id/batches", async (req) => {
      const { ticket } = await loadTicketWithDetails(db as unknown as Tx, req.params.id)
      const rows = (await db.execute(sql`select b.id, b.name, c.title as course,
          exists(select 1 from lms.batch_registrations r where r.batch_id = b.id and r.student_id = ${ticket.student_id}::uuid and r.state <> 'cancelled') as current
        from lms.cohort_batches b left join lms.courses c on c.id = b.course_id
        where b.lifecycle not in ('Completed', 'Cancelled') order by b.name limit 200`)).rows as { id: string; name: string; course: string | null; current: boolean }[]
      return { current: rows.filter((b) => b.current), targets: rows.filter((b) => !b.current) }
    })

    // Batches and due dates belong to administrators, so the desk asks: the ticket says so and every administrator is notified.
    scope.post<{ Params: { id: string } }>("/api/support/tickets/:id/academic-request", async (req) => {
      const u = me(req)
      const b = parse(
        z.discriminatedUnion("kind", [
          z.object({ kind: z.literal("transfer"), target_batch_id: z.string().trim().min(1, "Choose a batch.") }),
          z.object({ kind: z.literal("extension"), days: z.number().int().min(1).max(14) }),
        ]),
        req.body,
      )
      return db.transaction(async (tx) => {
        let ask: string
        if (b.kind === "transfer") {
          const [target] = await tx.select({ name: cohort_batches.name, lifecycle: cohort_batches.lifecycle }).from(cohort_batches).where(eq(cohort_batches.id, b.target_batch_id))
          if (!target || ["Completed", "Cancelled"].includes(target.lifecycle)) throw notFound("That batch isn't open any more.")
          ask = `a move to ${target.name}`
        } else ask = `${b.days} more ${b.days === 1 ? "day" : "days"} for the assignment that's due`
        const { ticket: { student_id } } = await loadTicketWithDetails(tx, req.params.id)
        const [learner] = await tx.select({ name: users.full_name, role: users.role }).from(users).where(eq(users.id, student_id))
        if (learner?.role !== "Student") throw badRequest("Only a learner's ticket can ask for this.")
        const { reply, ticket } = await replyAsDesk(tx, u, req.params.id, { content: `We've asked the academic team for ${ask}. We'll update you here once they decide.` })
        const admins = await tx.select({ id: users.id }).from(users).where(and(inArray(users.role, ["Admin", "Super Admin"]), isNull(users.disabled_at)))
        for (const admin of admins) {
          await notify(tx, admin.id, "system", b.kind === "transfer" ? "Batch transfer requested" : "Extension requested", `${u.full_name} asked for ${ask} for ${learner.name} (${ticket.id}).`, b.kind === "transfer" ? "batches" : "courses")
        }
        await tx.insert(audit_events).values({ actor_id: u.id, actor_role: u.role, action: `support.${b.kind}-requested`, target: ticket.id, outcome: ask })
        return reply
      })
    })

    // Create a new support ticket
    scope.post("/api/support/tickets", async (req) => {
      const u = me(req)
      const b = parse(
        z.object({
          student_id: z.uuid("Choose the student this ticket is for."),
          category: z.string().trim().max(80).default("Other"),
          subject: z.string().trim().min(8, "Summarise the issue in at least 8 characters.").max(200),
          description: z.string().trim().min(20, "Describe what happened in at least 20 characters.").max(5000),
          priority: z.enum(["Low", "Medium", "High", "Urgent"]).default("Medium"),
          attachment_name: z.string().max(400).nullish(),
          attachment_size: z.string().max(40).nullish(),
          attachment_path: z.string().max(400).nullish(),
        }),
        req.body,
      )

      return db.transaction(async (tx) => {
        const studentId = b.student_id
        const [student] = await tx
          .select({ id: profiles.id })
          .from(profiles)
          .innerJoin(users, eq(users.id, profiles.id))
          .where(and(eq(profiles.id, studentId), eq(users.role, "Student")))
          .limit(1)
        if (!student) throw notFound("Student not found.")

        const [{ n }] = (
          await tx.execute(sql`select nextval(${sql.raw(`'lms.${ticket_number_seq.seqName}'`)}) as n`)
        ).rows as { n: string }[]

        const [ticket] = await tx
          .insert(support_tickets)
          .values({
            id: `TKT-${n}`,
            student_id: studentId,
            category: b.category.length >= 2 ? b.category : "Other",
            subject: b.subject,
            description: b.description,
            priority: b.priority,
            attachment_name: (b.attachment_name ?? "").slice(0, 200) || null,
            attachment_size: (b.attachment_size ?? "").slice(0, 40) || null,
            attachment_path: b.attachment_path || null,
            last_update_by: u.full_name,
          })
          .returning()

        await tx
          .insert(ticket_replies)
          .values({
            ticket_id: ticket.id,
            author_id: null,
            author_name: u.full_name,
            author_role: "Support Team",
            author_avatar: u.avatar_url,
            content: ticket.description,
            attachment_name: ticket.attachment_name,
            attachment_path: ticket.attachment_path,
          })
          .returning()

        await notify(tx, studentId, "system", `Ticket ${ticket.id} created`, `${ticket.subject}`, "support")

        return loadTicketWithDetails(tx, ticket.id)
      })
    })

    // Support stats
    scope.get("/api/support/stats", async () => {
      const statsRes = await db.execute(sql`
        select
          count(*) filter (where status = 'Open')::int as open,
          count(*) filter (where status in ('In Progress', 'Pending'))::int as in_progress,
          count(*) filter (where status = 'Resolved')::int as resolved,
          count(*) filter (where status = 'Closed')::int as closed,
          count(*) filter (where priority = 'Urgent')::int as urgent,
          count(*) filter (where priority = 'High')::int as high,
          count(*) filter (where priority = 'Medium')::int as medium,
          count(*) filter (where priority = 'Low')::int as low,
          count(*)::int as total,
          -- Minutes from a ticket being opened to its first staff reply, over the last 30 days.
          (select round(avg(extract(epoch from (f.first_at - t.created_at)) / 60))::int from lms.support_tickets t
            join lateral (select r.created_at as first_at from lms.ticket_replies r where r.ticket_id = t.id and r.author_role <> 'Student' order by r.created_at limit 1) f on true
            where t.created_at > now() - interval '30 days') as first_response_minutes,
          -- Chats where the learner is still waiting on an agent.
          (select count(*) from (select distinct on (m.student_id) m.student_id, m.sender, m.agent_id from lms.support_chat_messages m
            left join lms.support_chats c on c.student_id = m.student_id
            where m.created_at > now() - interval '30 days' and c.resolved_at is null
            order by m.student_id, m.created_at desc, m.id desc) last where last.sender = 'student' or last.agent_id is null)::int as waiting_chats
        from lms.support_tickets
      `)
      const stats = (statsRes.rows[0] as any) || {}
      const settings = await supportSettings(db)

      return {
        open: stats.open ?? 0,
        inProgress: stats.in_progress ?? 0,
        resolved: stats.resolved ?? 0,
        closed: stats.closed ?? 0,
        urgent: stats.urgent ?? 0,
        high: stats.high ?? 0,
        medium: stats.medium ?? 0,
        low: stats.low ?? 0,
        total: stats.total ?? 0,
        firstResponseMinutes: stats.first_response_minutes ?? null,
        waitingChats: stats.waiting_chats ?? 0,
        urgentTargetMinutes: settings.urgent_target_minutes,
      }
    })
  })
}
