import { listSessions } from "../../live/access.js"
import { sessionInput } from "../../live/routes.js"
import { createSession } from "../../live/sessions.js"
import crypto from "node:crypto"
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm"
import type { FastifyInstance } from "fastify"
import { z } from "zod"
import type { AppContext } from "../../context.js"
import {
  campus_events,
  courses,
  course_modules,
  course_questions,
  enrollments,
  lessons,
  support_tickets,
  ticket_replies,
} from "../../db/schema.js"
import { forbidden, notFound } from "../../errors.js"
import { minutesLabel } from "../../learning/content.js"
import { authenticate, me, parse } from "../../http.js"
import { assertCourseAccess, isAdmin, teacherCourseIds, teacherStudentPredicate } from "../../auth/access.js"
import { ticketRoutes } from "../student/support.js"
import { supportSettings } from "../support/settings.js"
import { student360 } from "../admin/operations.js"

/** Every result a learner has been given: released assignment scores and submitted quizzes, as percentages. */
const resultRows = sql`
  select s.student_id, a.course_id, a.id as assignment_id, s.score * 100.0 / a.max_marks as pct, s.graded_at as at
    from lms.assignment_submissions s join lms.assignments a on a.id = s.assignment_id where s.status = 'Graded' and s.score is not null
  union all
  select t.student_id, q.course_id, null as assignment_id, t.pct::numeric as pct, t.submitted_at as at
    from lms.quiz_attempts t join lms.quizzes q on q.id = t.quiz_id where t.submitted_at is not null`

export async function teacherModule(app: FastifyInstance, ctx: AppContext) {
  const db = ctx.db

  await app.register(
    async (scope) => {
      scope.addHook("preHandler", authenticate(ctx, ["Teacher", "Admin", "Super Admin"]))

      // 0. List teacher courses with full curriculum
      scope.get("/courses", async (req) => {
        const ids = await teacherCourseIds(db, me(req))
        const [courseRows, modulesRows, lessonsRows, enrolledCounts] = await Promise.all([
          db.select().from(courses).where(inArray(courses.id, ids)).orderBy(asc(courses.position), asc(courses.title)),
          db.select().from(course_modules).where(and(inArray(course_modules.course_id, ids), isNull(course_modules.archived_at))).orderBy(asc(course_modules.position)),
          db.select().from(lessons).where(and(inArray(lessons.course_id, ids), isNull(lessons.archived_at))).orderBy(asc(lessons.position)),
          db.select({ course_id: enrollments.course_id, n: sql<number>`count(*)::int` }).from(enrollments).where(and(inArray(enrollments.course_id, ids), teacherStudentPredicate(me(req), enrollments.student_id, enrollments.course_id))).groupBy(enrollments.course_id),
        ])

        const countMap = new Map(enrolledCounts.map((e) => [e.course_id, e.n]))
        const lessonsByModule = new Map<string, typeof lessonsRows>()
        for (const l of lessonsRows) {
          const arr = lessonsByModule.get(l.module_id) || []
          arr.push(l)
          lessonsByModule.set(l.module_id, arr)
        }

        const modulesByCourse = new Map<string, any[]>()
        for (const m of modulesRows) {
          const arr = modulesByCourse.get(m.course_id) || []
          const modLessons = lessonsByModule.get(m.id) || []
          arr.push({
            id: m.id,
            title: m.title,
            description: "",
            objectives: [],
            completed: false,
            progress: 0,
            lessons: modLessons.map((l) => ({
              id: l.id,
              title: l.title,
              duration: minutesLabel(l.minutes),
              completed: false,
              type: l.type === "video" ? "Video Lecture" : l.type === "slides" ? "Slides" : l.type === "notes" ? "Notes" : l.type === "code" ? "Coding exercise" : "Reading",
              description: l.summary || "",
              objectives: [],
              contentSummary: l.summary || "",
              materials: [],
              resourceType: l.type,
              videoUrl: l.video_url || undefined,
            })),
          })
          modulesByCourse.set(m.course_id, arr)
        }

        const result = courseRows.map((c) => {
          const cModules = modulesByCourse.get(c.id) || []
          const totalLessons = cModules.reduce((acc, m) => acc + m.lessons.length, 0)
          return {
            id: c.id,
            code: c.code,
            name: c.title,
            thumbnail: c.image || "/assets/course_genai.jpg",
            description: c.description,
            enrolledStudentsCount: countMap.get(c.id) || 0,
            modulesCount: cModules.length,
            lessonsCount: totalLessons,
            progress: 0,
            status: "Active" as const,
            tone: "purple" as const,
            assignedClass: "Cohort · " + c.category,
            term: "Term 1 (2026)",
            instructor: c.instructor,
            enrolledStudentIds: [],
            modules: cModules,
          }
        })

        return { courses: result }
      })

      // Compatibility routes use the same persisted sessions and batch scope as the shared live module.
      scope.get("/classes", async req => ({ classes: await listSessions(db, me(req)) }))
      scope.post("/classes", async req => {
        const hint = parse(z.object({ course_id: z.string().optional() }), req.body)
        if (hint.course_id) await assertCourseAccess(db, me(req), hint.course_id)
        const session = await createSession(ctx, me(req), parse(sessionInput, req.body))
        return { classSession: { id: session.id, title: session.title, starts_at: session.starts_at, ends_at: session.ends_at, status: session.status } }
      })

      // 3. List doubts / student questions
      scope.get("/doubts", async (req) => {
        const ids = await teacherCourseIds(db, me(req))
        const questions = await db
          .select({
            id: course_questions.id,
            course_id: course_questions.course_id,
            course_title: courses.title,
            student_id: course_questions.author_id,
            student_name: course_questions.author_name,
            student_avatar: course_questions.author_avatar,
            body: course_questions.body,
            votes: course_questions.vote_count,
            answer: course_questions.answer_text,
            answer_author: course_questions.answer_author,
            created_at: course_questions.created_at,
          })
          .from(course_questions)
          .leftJoin(courses, eq(courses.id, course_questions.course_id))
          .where(and(inArray(course_questions.course_id, ids), teacherStudentPredicate(me(req), course_questions.author_id, course_questions.course_id)))
          .orderBy(desc(course_questions.created_at))

        return { doubts: questions }
      })

      // 4. Answer / resolve a doubt
      scope.post<{ Params: { id: string } }>("/doubts/:id/reply", async (req) => {
        const u = me(req)
        const b = parse(
          z.object({
            answer: z.string().min(1).max(5000),
          }),
          req.body,
        )

        const [question] = await db.select().from(course_questions).where(eq(course_questions.id, req.params.id))
        if (!question) throw notFound("Question not found.")
        await assertCourseAccess(db, u, question.course_id)
        const allowed = await db.select({ id: course_questions.id }).from(course_questions).where(and(eq(course_questions.id, question.id), teacherStudentPredicate(u, course_questions.author_id, course_questions.course_id)))
        if (!allowed.length) throw forbidden("This learner is not assigned to you.")
        const [updated] = await db
          .update(course_questions)
          .set({
            answer_text: b.answer.trim(),
            answer_author: u.full_name || "Instructor",
          })
          .where(eq(course_questions.id, req.params.id))
          .returning()

        if (!updated) throw notFound("Doubt question not found.")
        return { doubt: updated }
      })

      // 5. List calendar events
      scope.get("/calendar", async () => {
        const events = await db
          .select()
          .from(campus_events)
          .orderBy(asc(campus_events.starts_at))

        return { events }
      })

      // 6. Create calendar event
      scope.post("/calendar", async (req) => {
        if (!isAdmin(me(req))) throw forbidden("Only admins can create campus-wide events.")
        const b = parse(
          z.object({
            title: z.string().min(3).max(200),
            description: z.string().max(2000).default(""),
            location: z.string().max(120).default("Online Lab"),
            starts_at: z.string().datetime(),
            ends_at: z.string().datetime().optional(),
            category: z.enum(["Hackathons", "Guest Lectures", "Workshops", "Academic"]).default("Workshops"),
            speaker: z.string().optional(),
            time_label: z.string().default(""),
          }),
          req.body,
        )

        const [event] = await db
          .insert(campus_events)
          .values({
            id: crypto.randomUUID(),
            title: b.title,
            description: b.description,
            location: b.location,
            starts_at: new Date(b.starts_at),
            ends_at: b.ends_at ? new Date(b.ends_at) : undefined,
            category: b.category,
            speaker: b.speaker,
            time_label: b.time_label,
          })
          .returning()

        return { event }
      })

      // 7. List students enrolled across teacher courses
      scope.get("/students", async (req) => {
        const ids = await teacherCourseIds(db, me(req))
        const rows = (
          await db.execute(sql`
            select
              u.id, u.full_name as name, u.email, u.avatar_url, u.last_seen_at,
              coalesce(p.batch, '') as batch_name,
              coalesce(p.roll_number, '') as roll_number,
              coalesce(p.program, 'Artificial Intelligence') as program,
              count(distinct e.course_id)::int as enrolled_courses,
              coalesce(jsonb_agg(distinct e.course_id) filter (where e.course_id is not null), '[]'::jsonb) as course_ids,
              -- Lessons finished, and results already released, in this teacher's courses; null when there is nothing to measure.
              (select round(100.0 * count(lp.lesson_id) / nullif(count(*), 0))::int
                 from lms.enrollments pe join lms.lessons l on l.course_id = pe.course_id and l.archived_at is null
                 left join lms.lesson_progress lp on lp.lesson_id = l.id and lp.student_id = u.id
                 where pe.student_id = u.id and pe.course_id in (select jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))) as progress,
              (select round(avg(r.pct))::int from (${resultRows}) r
                 where r.student_id = u.id and r.course_id in (select jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))) as average_score,
              -- Share of ended classes, in batches they have a confirmed place in, that they joined; null before any class.
              (select round(100.0 * count(a.joined_at) / nullif(count(*), 0))::int
                 from lms.live_sessions s join lms.batch_registrations r on r.batch_id = s.batch_id and r.student_id = u.id and r.state = 'confirmed'
                 left join lms.session_attendance a on a.session_id = s.id and a.student_id = u.id
                 where s.status = 'Ended') as attendance_rate,
              -- Assignments in this teacher's courses the learner is enrolled in and hasn't submitted yet.
              (select count(*)::int from lms.assignments a
                 join lms.enrollments ae on ae.course_id = a.course_id and ae.student_id = u.id
                 where a.course_id in (select jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))
                   and not exists (select 1 from lms.assignment_submissions sub where sub.assignment_id = a.id and sub.student_id = u.id)) as pending_assignments
            from lms.users u
            left join lms.profiles p on p.id = u.id
            left join lms.enrollments e on e.student_id = u.id and e.course_id in (select jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))
            where u.role = 'Student' and ${teacherStudentPredicate(me(req))}
            group by u.id, u.full_name, u.email, u.avatar_url, u.last_seen_at, p.batch, p.roll_number, p.program
            order by u.full_name asc
          `)
        ).rows

        return { students: rows }
      })

      // 7b. The batches this teacher is assigned to (an admin sees every batch), with roster size, co-teachers and the next class.
      scope.get("/batches", async (req) => {
        const u = me(req)
        const rows = (
          await db.execute(sql`
            select b.id, b.name, b.course_id, c.title as course_title, c.code as course_code, c.category as course_category,
              b.lifecycle, to_char(b.starts_at at time zone b.timezone, 'YYYY-MM-DD') as start_date, to_char((b.ends_at - interval '1 millisecond') at time zone b.timezone, 'YYYY-MM-DD') as end_date, b.schedule, b.timezone, b.delivery_mode, b.max_seats,
              b.instructor, b.instructor_avatar, b.replay_delay_hours, b.access_expiry_months, b.meeting_url,
              (select count(*) from lms.batch_students bs where bs.batch_id = b.id and bs.status in ('Active','At Risk','Completed','Paused'))::int as learners,
              (select count(*) from lms.batch_students bs where bs.batch_id = b.id and bs.status = 'Waitlisted')::int as waitlisted,
              (select count(*) from lms.live_sessions s where s.batch_id = b.id and s.status in ('Scheduled','Live') and s.ends_at >= now())::int as sessions_upcoming,
              (select coalesce(json_agg(t.full_name order by t.full_name), '[]'::json) from lms.batch_teachers bt join lms.users t on t.id = bt.teacher_id where bt.batch_id = b.id) as teachers,
              (select row_to_json(n) from (select s.id, s.title, s.starts_at, s.ends_at, s.status from lms.live_sessions s
                where s.batch_id = b.id and s.status in ('Scheduled','Live') and s.ends_at >= now() order by s.starts_at limit 1) n) as next_session
            from lms.cohort_batches b
            left join lms.courses c on c.id = b.course_id
            where ${isAdmin(u) ? sql`true` : sql`exists (select 1 from lms.batch_teachers me where me.batch_id = b.id and me.teacher_id = ${u.id}::uuid)`}
            order by case b.lifecycle when 'Running' then 0 when 'Scheduled' then 1 when 'Ready' then 2 else 3 end, b.starts_at desc nulls last, b.name`)
        ).rows
        return { batches: rows }
      })

      // 7c. One assigned batch: its details, teaching team, class counts and the learners with their progress.
      scope.get<{ Params: { id: string } }>("/batches/:id", async (req) => {
        const u = me(req)
        const id = req.params.id
        if (!isAdmin(u)) {
          const assigned = await db.execute(sql`select 1 from lms.batch_teachers where batch_id = ${id} and teacher_id = ${u.id}::uuid`)
          if (!assigned.rows.length) throw notFound("Batch not found")
        }
        const [batch] = (
          await db.execute(sql`
            select b.id, b.name, b.course_id, c.title as course_title, c.code as course_code, c.category as course_category,
              b.lifecycle, to_char(b.starts_at at time zone b.timezone, 'YYYY-MM-DD') as start_date, to_char((b.ends_at - interval '1 millisecond') at time zone b.timezone, 'YYYY-MM-DD') as end_date, b.starts_at, b.ends_at, b.schedule, b.timezone, b.delivery_mode,
              b.max_seats, b.replay_enabled, b.replay_delay_hours, b.access_expiry_months, b.meeting_url, b.instructor, b.instructor_avatar, b.notes,
              (select count(*) from lms.live_sessions s where s.batch_id = b.id and s.status <> 'Cancelled')::int as sessions_total,
              (select count(*) from lms.live_sessions s where s.batch_id = b.id and s.status = 'Ended')::int as sessions_held,
              (select count(*) from lms.live_sessions s where s.batch_id = b.id and s.status in ('Scheduled','Live') and s.ends_at >= now())::int as sessions_upcoming,
              (select count(*) from lms.lessons l where l.course_id = b.course_id and l.archived_at is null)::int as total_lessons
            from lms.cohort_batches b left join lms.courses c on c.id = b.course_id
            where b.id = ${id}`)
        ).rows as Record<string, any>[]
        if (!batch) throw notFound("Batch not found")
        const [teachers, students] = await Promise.all([
          db.execute(sql`select u.id, u.full_name as name, u.email, u.avatar_url from lms.batch_teachers bt join lms.users u on u.id = bt.teacher_id
            where bt.batch_id = ${id} order by u.full_name`),
          db.execute(sql`
            select u.id, u.full_name as name, u.email, u.avatar_url, coalesce(p.roll_number, '') as roll_number,
              bs.status, bs.enrolled_at,
              (select count(*) from lms.live_sessions ls where ls.batch_id = bs.batch_id and ls.status = 'Ended' and ls.starts_at >= bs.enrolled_at)::int as sessions_held,
              (select count(*) from lms.live_sessions ls join lms.session_attendance sa on sa.session_id = ls.id and sa.student_id = bs.student_id
                where ls.batch_id = bs.batch_id and ls.status = 'Ended' and ls.starts_at >= bs.enrolled_at)::int as sessions_attended,
              (select count(*) from lms.lesson_progress lp join lms.lessons l on l.id = lp.lesson_id and l.archived_at is null
                where lp.student_id = bs.student_id and lp.course_id = ${batch.course_id})::int as completed_lessons,
              (select max(lp.completed_at) from lms.lesson_progress lp where lp.student_id = bs.student_id and lp.course_id = ${batch.course_id}) as last_activity
            from lms.batch_students bs join lms.users u on u.id = bs.student_id left join lms.profiles p on p.id = u.id
            where bs.batch_id = ${id} order by u.full_name`),
        ])
        return { batch, teachers: teachers.rows, students: students.rows }
      })

      // 7d. Student 360 for a learner the teacher teaches, limited to the teacher's own courses and batches; no payments.
      scope.get<{ Params: { id: string } }>("/students/:id/360", async (req) => {
        const u = me(req)
        const id = parse(z.uuid(), req.params.id)
        if (isAdmin(u)) return student360(db, ctx.config.CAMPUS_TZ, id)
        const taught = await db.execute(sql`select 1 where ${teacherStudentPredicate(u, sql`${id}::uuid`)}`)
        if (!taught.rows.length) throw notFound("Student not found")
        const batchIds = (await db.execute(sql`select batch_id from lms.batch_teachers where teacher_id = ${u.id}::uuid`)).rows.map((r) => String(r.batch_id))
        return student360(db, ctx.config.CAMPUS_TZ, id, { courseIds: await teacherCourseIds(db, u), batchIds })
      })

      // 7e. The teacher's own support tickets, with the desk's replies.
      scope.get("/support/tickets", async (req) => {
        const tickets = await db.select().from(support_tickets).where(eq(support_tickets.student_id, me(req).id)).orderBy(desc(support_tickets.created_at)).limit(50)
        const replies = await db.select().from(ticket_replies).where(inArray(ticket_replies.ticket_id, tickets.map((t) => t.id))).orderBy(asc(ticket_replies.created_at))
        return { tickets, replies, contact_email: (await supportSettings(db)).contact_email }
      })
      await ticketRoutes(scope, ctx, "/support")

      // 8. Teacher analytics: counts, the last eight weeks of attendance and scores, and results per course and assignment.
      scope.get<{ Querystring: { course_id?: string } }>("/analytics", async (req) => {
        const u = me(req)
        const courseId = parse(z.string().optional(), req.query.course_id)
        if (courseId) await assertCourseAccess(db, u, courseId)
        const ids = courseId ? [courseId] : await teacherCourseIds(db, u)
        // Ended classes of the batches they teach, one row per confirmed learner.
        const classes = sql`
          select b.course_id, s.starts_at as at, (a.joined_at is not null) as joined
          from lms.live_sessions s join lms.cohort_batches b on b.id = s.batch_id
            join lms.batch_registrations r on r.batch_id = s.batch_id and r.state = 'confirmed'
            left join lms.session_attendance a on a.session_id = s.id and a.student_id = r.student_id
          where s.status = 'Ended' and b.course_id in (select id from c)
            and ${isAdmin(u) ? sql`true` : sql`exists (select 1 from lms.batch_teachers bt where bt.batch_id = b.id and bt.teacher_id = ${u.id}::uuid)`}`
        const results = sql`select r.* from (${resultRows}) r where r.course_id in (select id from c) and ${teacherStudentPredicate(u, sql`r.student_id`, sql`r.course_id`)}`
        const inScope = sql`c as (select id from lms.courses where id in (select jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)))`
        const [weeks, byCourse, assignmentRows] = await Promise.all([
          db.execute(sql`
            with ${inScope}, k as (${classes}), r as (${results}),
              w as (select generate_series(date_trunc('week', now() at time zone 'Asia/Kolkata') - interval '7 weeks', date_trunc('week', now() at time zone 'Asia/Kolkata'), interval '1 week') as start)
            select to_char(w.start, 'YYYY-MM-DD') as week,
              (select round(100.0 * count(*) filter (where k.joined) / nullif(count(*), 0))::int from k where date_trunc('week', k.at at time zone 'Asia/Kolkata') = w.start) as attendance,
              (select round(avg(r.pct))::int from r where date_trunc('week', r.at at time zone 'Asia/Kolkata') = w.start) as average
            from w order by w.start`),
          db.execute(sql`
            with ${inScope}, k as (${classes}), r as (${results})
            select c.id as course_id,
              (select round(100.0 * count(*) filter (where k.joined) / nullif(count(*), 0))::int from k where k.course_id = c.id) as attendance,
              (select round(avg(r.pct))::int from r where r.course_id = c.id) as average
            from c`),
          db.execute(sql`
            with ${inScope}, r as (${results})
            select a.id, a.title, a.course_id, round(avg(r.pct))::int as average, count(*)::int as graded
            from r join lms.assignments a on a.id = r.assignment_id
            group by a.id, a.title, a.course_id, a.due_at order by a.due_at desc limit 12`),
        ])
        const [stats] = (
          await db.execute(sql`
            with c as (select id from lms.courses where id in (select jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)))
            select
              (select count(distinct e.student_id) from lms.enrollments e where e.course_id in (select id from c)
                and ${teacherStudentPredicate(me(req), sql`e.student_id`, sql`e.course_id`)})::int as total_students,
              (select count(*) from c)::int as total_courses,
              (select count(*) from lms.live_sessions s join lms.cohort_batches b on b.id=s.batch_id where b.course_id in (select id from c)
                and exists(select 1 from lms.batch_teachers bt where bt.batch_id=b.id and bt.teacher_id=${me(req).id}::uuid))::int as live_sessions_scheduled,
              (select count(*) from lms.course_questions q where q.course_id in (select id from c) and q.answer_text is null
                and ${teacherStudentPredicate(me(req), sql`q.author_id`, sql`q.course_id`)})::int as pending_doubts
          `)
        ).rows as any[]

        return {
          analytics: {
            total_students: stats?.total_students || 0,
            total_courses: stats?.total_courses || 0,
            live_sessions: stats?.live_sessions_scheduled || 0,
            pending_doubts: stats?.pending_doubts || 0,
          },
          weeks: weeks.rows,
          courses: byCourse.rows,
          assignments: assignmentRows.rows,
        }
      })
    },
    { prefix: "/api/teacher" },
  )
}
