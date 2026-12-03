import { and, desc, eq, inArray, sql } from "drizzle-orm"
import type { FastifyInstance } from "fastify"
import { z } from "zod"
import type { AppContext } from "../context.js"
import { course_offers, courses, orders, payments, refunds, users } from "../db/schema.js"
import { conflict, notFound, unauthorized } from "../errors.js"
import { authenticate, contains, me, pageQuery, parse } from "../http.js"
import { receiveWebhook, reconcileOrder } from "./jobs.js"
import { checkout, provider, reconcilePayment, requestOrderRefund, validSignature } from "./service.js"

export async function paymentModule(app: FastifyInstance, ctx: AppContext) {
  // Courses are Coursera-style: one self-paced offer per course (free or paid). Batches are never listed under a course.
  app.get("/api/catalog/offers", { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async req => {
    const query = parse(z.object({ course_id: z.string().min(1) }), req.query)
    const offers = await ctx.db.select({ id: course_offers.id, title: course_offers.title, price: course_offers.price, currency: course_offers.currency, mode: course_offers.mode }).from(course_offers)
      .innerJoin(courses, eq(courses.id, course_offers.course_id)).where(and(eq(course_offers.course_id, query.course_id), eq(course_offers.mode, "self_paced"), eq(course_offers.status, "Published"), eq(courses.status, "Published"), sql`${courses.deleted_at} is null`))
    return { offers: offers.map(o => ({ ...o, batches: [] })) }
  })
  // Live batches are a separate product: their own price, seats, schedule and videos. No course is involved.
  app.get("/api/catalog/batches", { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async () => {
    const rows = await ctx.db.execute(sql`select b.id,b.name,b.instructor,b.instructor_avatar,b.starts_at,b.ends_at,to_char(b.starts_at at time zone b.timezone,'YYYY-MM-DD') as start_date,to_char((b.ends_at - interval '1 millisecond') at time zone b.timezone,'YYYY-MM-DD') as end_date,b.schedule,b.timezone,b.max_seats,b.delivery_mode,
        b.lifecycle,b.allow_late_join,b.registration_deadline,o.id as offer_id,o.price,o.currency,c.title as topic,
        greatest(0, b.max_seats - (select count(*) from lms.batch_registrations r where r.batch_id=b.id and r.state in ('confirmed','paused'))
          - (select count(*) from lms.seat_reservations x where x.batch_id=b.id and x.state='active' and x.expires_at>now()))::int as seats_left
      from lms.cohort_batches b left join lms.course_offers o on o.id=b.offer_id and o.status='Published' left join lms.courses c on c.id=b.course_id and c.deleted_at is null
      where o.id is not null and (b.lifecycle in ('Recruiting','Ready','Scheduled') or (b.lifecycle='Running' and b.allow_late_join=true))
        and (b.registration_deadline is null or b.registration_deadline>now() or (b.lifecycle='Running' and b.allow_late_join=true))
      order by b.starts_at nulls last, b.created_at desc limit 200`)
    return { batches: rows.rows }
  })
  await app.register(async scope => {
    scope.removeContentTypeParser("application/json")
    scope.addContentTypeParser("application/json", { parseAs: "buffer", bodyLimit: 256 * 1024 }, (_req, body, done) => done(null, body))
    scope.post("/razorpay", { bodyLimit: 256 * 1024, config: { rateLimit: false } }, async (req, reply) => {
      const result = await receiveWebhook(ctx, req.body as Buffer, String(req.headers["x-razorpay-signature"] ?? ""), String(req.headers["x-razorpay-event-id"] ?? ""))
      return reply.code(202).send(result)
    })
  }, { prefix: "/api/webhooks" })
  await app.register(async scope => {
    scope.addHook("preHandler", authenticate(ctx, ["Student"]))
    scope.post("/checkout", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async req => checkout(ctx, me(req).id, parse(z.object({ offer_id: z.string().min(1), batch_id: z.string().optional(), idempotency_key: z.string().uuid() }), req.body)))
    // The learner's live batches: each is a separate product from any course, so it carries its own schedule and content counts.
    scope.get("/batches", async req => {
      const rows = await ctx.db.execute(sql`select b.id,b.name,b.instructor,b.instructor_avatar,b.schedule,b.timezone,b.starts_at,b.ends_at,b.lifecycle,b.delivery_mode,b.replay_enabled,
          r.state as registration_state,r.confirmed_at,c.title as topic,
          (select min(s.starts_at) from lms.live_sessions s where s.batch_id=b.id and s.status='Scheduled' and s.starts_at>now()) as next_session_at,
          (select count(*)::int from lms.recordings x join lms.media_assets a on a.id=x.asset_id where x.batch_id=b.id and x.status='Published' and x.release_at<=now() and x.expires_at>now() and a.state='ready' and x.session_id is not null) as replay_count,
          (select count(*)::int from lms.recordings x join lms.media_assets a on a.id=x.asset_id where x.batch_id=b.id and x.status='Published' and x.release_at<=now() and x.expires_at>now() and a.state='ready' and x.session_id is null) as video_count
        from lms.batch_registrations r join lms.cohort_batches b on b.id=r.batch_id left join lms.courses c on c.id=b.course_id and c.deleted_at is null
        where r.student_id=${me(req).id}::uuid and r.state in ('confirmed','waitlisted','paused') order by b.starts_at nulls last, b.created_at desc`)
      return { batches: rows.rows }
    })
    scope.get("/orders", async req => ({ orders: await ctx.db.select().from(orders).where(eq(orders.student_id, me(req).id)).orderBy(desc(orders.created_at)) }))
    scope.get<{ Params: { id: string } }>("/orders/:id", async req => {
      const [order] = await ctx.db.select().from(orders).where(and(eq(orders.id, req.params.id), eq(orders.student_id, me(req).id)))
      if (!order) throw notFound()
      return { order }
    })
    scope.post<{ Params: { id: string } }>("/orders/:id/verify", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async req => {
      const input = parse(z.object({ razorpay_payment_id: z.string(), razorpay_order_id: z.string(), razorpay_signature: z.string() }), req.body)
      const [order] = await ctx.db.select().from(orders).where(and(eq(orders.id, req.params.id), eq(orders.student_id, me(req).id)))
      if (!order) throw notFound()
      if (!order.provider_order_id || input.razorpay_order_id !== order.provider_order_id || !validSignature(`${order.provider_order_id}|${input.razorpay_payment_id}`, input.razorpay_signature, ctx.config.RAZORPAY_KEY_SECRET)) throw unauthorized("Invalid checkout confirmation")
      const remote = await provider(ctx).fetchPayment(input.razorpay_payment_id)
      if (remote.id !== input.razorpay_payment_id || remote.order_id !== order.provider_order_id) throw conflict("Payment does not belong to this checkout")
      await reconcilePayment(ctx, remote)
      return { order: (await ctx.db.select().from(orders).where(eq(orders.id, order.id)))[0] }
    })
  }, { prefix: "/api/student" })
}

/** Rows grouped by order_id. */
function byOrder<T extends { order_id: string }>(rows: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>()
  for (const r of rows) map.set(r.order_id, [...(map.get(r.order_id) ?? []), r])
  return map
}

export async function paymentAdminRoutes(app: FastifyInstance, ctx: AppContext) {
  // One page of orders (newest first, searchable) with totals over the whole ledger.
  app.get("/orders", async req => {
    const p = parse(pageQuery, req.query)
    const match = p.q ? sql`(${users.full_name} ilike ${contains(p.q)} or ${users.email} ilike ${contains(p.q)} or ${orders.offer_title} ilike ${contains(p.q)} or ${orders.status} ilike ${contains(p.q)} or ${orders.id} = ${p.q})` : undefined
    const [rows, [{ total }], [totals], monthly, recent, [{ refund_pending }]] = await Promise.all([
      ctx.db.select({ order: orders, student_name: users.full_name, student_email: users.email }).from(orders).innerJoin(users, eq(users.id, orders.student_id))
        .where(match).orderBy(desc(orders.created_at), desc(orders.id)).limit(p.limit).offset(p.offset),
      ctx.db.select({ total: sql<number>`count(*)::int` }).from(orders).innerJoin(users, eq(users.id, orders.student_id)).where(match),
      ctx.db.select({ gross: sql<number>`coalesce(sum(${payments.amount}),0)::bigint`, refunded: sql<number>`coalesce(sum(${payments.refunded_amount}),0)::bigint`, count: sql<number>`count(*)::int`,
        last30: sql<number>`coalesce(sum(${payments.amount}) filter (where ${payments.captured_at} >= now()-interval '30 days'),0)::bigint`,
        prior30: sql<number>`coalesce(sum(${payments.amount}) filter (where ${payments.captured_at} >= now()-interval '60 days' and ${payments.captured_at} < now()-interval '30 days'),0)::bigint` })
        .from(payments).where(sql`${payments.captured_at} is not null`),
      ctx.db.execute(sql`select to_char(date_trunc('month', captured_at at time zone ${ctx.config.CAMPUS_TZ}),'YYYY-MM') as month, sum(amount)::bigint as amount, count(*)::int as count
        from lms.payments where captured_at >= now()-interval '25 months' group by 1 order by 1`),
      ctx.db.select({ payment: payments, order_id: orders.id, status: orders.status, offer_title: orders.offer_title, student_name: users.full_name, student_email: users.email })
        .from(payments).innerJoin(orders, eq(orders.id, payments.order_id)).innerJoin(users, eq(users.id, orders.student_id))
        .where(sql`${payments.captured_at} is not null`).orderBy(desc(payments.captured_at)).limit(5),
      ctx.db.select({ refund_pending: sql<number>`count(*)::int` }).from(orders).where(eq(orders.status, "refund_pending")),
    ])
    const ids = rows.map(r => r.order.id)
    const paymentsBy = byOrder(ids.length ? await ctx.db.select().from(payments).where(inArray(payments.order_id, ids)) : [])
    const refundsBy = byOrder(ids.length ? await ctx.db.select().from(refunds).where(inArray(refunds.order_id, ids)) : [])
    const gross = Number(totals.gross), returned = Number(totals.refunded)
    return { configured: Boolean(ctx.payments), test_mode: true, total,
      revenue: { currency: "INR", gross, refunded: returned, net: gross - returned, captured_payments: totals.count, refund_pending,
        last30: Number(totals.last30), prior30: Number(totals.prior30),
        monthly: monthly.rows.map(m => ({ month: String(m.month), amount: Number(m.amount), count: Number(m.count) })),
        recent: recent.map(r => ({ ...r.payment, order_id: r.order_id, order_status: r.status, offer_title: r.offer_title, student_name: r.student_name, student_email: r.student_email })) },
      orders: rows.map(({ order, ...student }) => ({ ...order, ...student, payments: paymentsBy.get(order.id) ?? [], refunds: refundsBy.get(order.id) ?? [] })) }
  })
  app.post<{ Params: { id: string } }>("/orders/:id/refund", async req => {
    const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(1000) }), req.body)
    return { refunds: await requestOrderRefund(ctx, req.params.id, reason, me(req).id), message: "Refund requested. Completion requires provider confirmation." }
  })
  app.post<{ Params: { id: string } }>("/orders/:id/reconcile", async req => { await reconcileOrder(ctx, req.params.id); return { ok: true } })
  app.delete("/orders/:id", async () => { throw conflict("Financial records cannot be deleted") })
  app.get("/revenue", async () => {
    const result = await ctx.db.execute(sql`select o.course_id, o.batch_id, coalesce(sum(p.amount) filter(where p.captured_at is not null),0)::bigint as gross,
      coalesce(sum(p.refunded_amount),0)::bigint as refunded from lms.orders o left join lms.payments p on p.order_id=o.id group by o.course_id, o.batch_id`)
    const line = (r: Record<string, unknown>) => ({ gross: Number(r.gross), refunded: Number(r.refunded), net: Number(r.gross) - Number(r.refunded) })
    // Course sales and live-batch sales are different products, so they are reported separately.
    return { currency: "INR", unit: "paise",
      courses: result.rows.filter(r => r.course_id && !r.batch_id).map(r => ({ course_id: r.course_id, ...line(r) })),
      batches: result.rows.filter(r => r.batch_id).map(r => ({ batch_id: r.batch_id, ...line(r) })) }
  })
}
