import { assessmentAccess, studentOfferings } from "../../assessments/access.js"
import { enqueueCompletion, lockAcademicRecord } from "../../completion/service.js"
import { lessonPlayback } from "../../storage/lesson-playback.js"
import { enrollFree } from "../../learning/offers.js"
import { requireEntitlement } from "../../learning/entitlements.js"
import { entitlement_grants } from "../../db/schema.js"
import { and, asc, count, desc, eq, sql } from "drizzle-orm"
import type { FastifyInstance } from "fastify"
import { z } from "zod"
import type { AppContext } from "../../context.js"
import type { Db } from "../../db/client.js"
import { invalidateUserCache } from "../../auth/users.js"
import { assignment_submissions, assignments, course_materials, course_modules, course_question_votes, course_questions, courses, enrollments, lesson_opens, lesson_progress, lessons, profiles, quiz_attempts, quizzes, study_activity, users } from "../../db/schema.js"
import { badRequest, conflict, forbidden, notFound } from "../../errors.js"
import { me, parse } from "../../http.js"
import { localDay } from "../../lib/time.js"
import { notify } from "./notify.js"
import { finalizeExpired } from "./quizzes.js"
import { assertCourseAccess } from "../../auth/access.js"
import { mediaKey, signedMedia } from "../../storage/protected.js"
import { ownObject, ownPhoto, phoneNumber, studentProfile, trimmed } from "./shared.js"
import { publishRealtime } from "../../reliability/realtime.js"

const CATALOG_TTL_MS = 30_000
let catalogCache: {
  expiresAt: number
  data: {
    courseRows: (typeof courses.$inferSelect)[]
    modules: (typeof course_modules.$inferSelect)[]
    lessonRows: {
      id: string
      module_id: string
      course_id: string
      position: number
      title: string
      minutes: number
      type: string
      summary: string
      video_url: string | null
      video_qualities: unknown
    }[]
    assignmentRows: (typeof assignments.$inferSelect)[]
    quizRows: (typeof quizzes.$inferSelect)[]
  }
} | null = null

export function invalidateCatalogCache() {
  catalogCache = null
}

async function getCatalogData(db: Db) {
  const now = Date.now()
  if (catalogCache && now < catalogCache.expiresAt) {
    return catalogCache.data
  }
  const [courseRows, modules, lessonRows, assignmentRows, quizRows] = await Promise.all([
    db.select().from(courses).orderBy(asc(courses.position)),
    db.select().from(course_modules).where(sql`${course_modules.archived_at} is null`).orderBy(asc(course_modules.course_id), asc(course_modules.position)),
    db
      .select({
        id: lessons.id,
        module_id: lessons.module_id,
        course_id: lessons.course_id,
        position: lessons.position,
        title: lessons.title,
        minutes: lessons.minutes,
        type: lessons.type,
        summary: lessons.summary,
        video_url: lessons.video_url,
        video_qualities: lessons.video_qualities,
      })
      .from(lessons)
      .where(sql`${lessons.archived_at} is null`)
      .orderBy(asc(lessons.course_id), asc(lessons.position)),
    db.select().from(assignments).orderBy(asc(assignments.due_at)),
    db.select().from(quizzes).orderBy(asc(quizzes.due_at)),
  ])
  const data = { courseRows, modules, lessonRows, assignmentRows, quizRows }
  catalogCache = { data, expiresAt: Date.now() + CATALOG_TTL_MS }
  return data
}

export async function courseRoutes(app: FastifyInstance, ctx: AppContext) {
  const db = ctx.db

  // Everything most pages share, in one round trip.
  app.get("/api/student/core", async (req) => {
    const s = me(req)
    await finalizeExpired(db, s.id)
    const [catalog, profile, enrolled, progress, submissions, attempts, requests] = await Promise.all([
      getCatalogData(db),
      studentProfile(db, s.id),
      db.selectDistinct({ course_id: enrollments.course_id, enrolled_at: enrollments.enrolled_at }).from(enrollments).innerJoin(entitlement_grants, and(eq(entitlement_grants.student_id, enrollments.student_id), eq(entitlement_grants.course_id, enrollments.course_id))).where(and(eq(enrollments.student_id, s.id), sql`${entitlement_grants.revoked_at} is null and ${entitlement_grants.starts_at} <= now() and (${entitlement_grants.expires_at} is null or ${entitlement_grants.expires_at} > now())`)),
      db.select({ lesson_id: lesson_progress.lesson_id, completed_at: lesson_progress.completed_at }).from(lesson_progress).where(eq(lesson_progress.student_id, s.id)),
      db.select().from(assignment_submissions).where(eq(assignment_submissions.student_id, s.id)),
      db.select().from(quiz_attempts).where(eq(quiz_attempts.student_id, s.id)).orderBy(asc(quiz_attempts.started_at)),
      db.execute(sql`
        select r.id, s.assignment_id, r.status, r.original_score, r.revised_score, r.created_at, r.resolved_at
        from lms.reevaluation_requests r join lms.assignment_submissions s on s.id = r.submission_id
        where r.student_id = ${s.id}::uuid`),
    ])
    const allowed = new Set(enrolled.map((e) => e.course_id))
    const assessmentRows=await studentOfferings(db,s.id)
    const assignmentIds=new Set(assessmentRows.map(o=>o.assignment_id)),quizIds=new Set(assessmentRows.map(o=>o.quiz_id))
    const datedAssessment=<T extends {id:string;due_at:Date}>(row:T,kind:"quiz"|"assignment")=>{
      const o=assessmentRows.find(o=>(kind==="quiz"?o.quiz_id:o.assignment_id)===row.id)
      return o&&o.context!=="legacy"?{...row,due_at:o.effective_due_at?new Date(o.effective_due_at):row.due_at}:row
    }
    const latestSubmissions=[...new Map(submissions.sort((a,b)=>a.attempt_number-b.attempt_number).map(s=>[s.assignment_id,s])).values()]
    const reevaluations = requests.rows
    return {
      profile,
      courses: catalog.courseRows.filter((c) => allowed.has(c.id)),
      modules: catalog.modules.filter((m) => allowed.has(m.course_id)),
      lessons: catalog.lessonRows.filter((l) => allowed.has(l.course_id)).map((l) => ({ ...l, video_url: null, video_qualities: {} })),
      enrollments: enrolled,
      progress,
      assignments: catalog.assignmentRows.filter((a) => allowed.has(a.course_id)&&assignmentIds.has(a.id)).map(a=>datedAssessment(a,"assignment")),
      submissions: latestSubmissions,
      assessment_offerings: assessmentRows,
      quizzes: catalog.quizRows.filter((q) => allowed.has(q.course_id)&&quizIds.has(q.id)).map(q=>datedAssessment(q,"quiz")),
      attempts,
      reevaluations,
    }
  })

  app.get("/api/student/profile", async (req) => studentProfile(db, me(req).id))

  const profilePatch = z
    .object({
      full_name: z.string().trim().min(1, "Enter your name.").max(120).optional(),
      phone: z.string().trim().max(40).optional(),
      location: z.string().trim().max(120).optional(),
      bio: z.string().trim().max(200, "Keep the bio under 200 characters.").optional(),
      avatar_url: z.string().max(400).nullable().optional(),
      notification_prefs: z.record(z.string(), z.unknown()).optional(),
      quiet_hours: z.string().regex(/^(off|[0-9]{2}-[0-9]{2})$/).optional(),
      ui_state: z.record(z.string(), z.unknown()).optional(),
    })
    .strict()

  app.patch("/api/student/profile", async (req) => {
    const s = me(req)
    const p = parse(profilePatch, req.body)
    if (p.avatar_url) {
      if (!/^\/assets\/[\w.-]+$/.test(p.avatar_url)) await ownPhoto(ctx, s, p.avatar_url)
    }
    if (p.phone !== undefined && !s.is_demo) p.phone = phoneNumber(p.phone)
    if ([p.ui_state, p.notification_prefs].some((v) => v && JSON.stringify(v).length > 8000)) throw badRequest("That's too much to save.")
    return db.transaction(async (tx) => {
      const account: Partial<typeof users.$inferInsert> = {}
      if (p.full_name !== undefined) account.full_name = p.full_name
      if (p.avatar_url !== undefined) account.avatar_url = p.avatar_url
      if (Object.keys(account).length) {
        await tx.update(users).set({ ...account, updated_at: new Date() }).where(eq(users.id, s.id))
        invalidateUserCache(s.id)
      }
      const { full_name: _n, avatar_url: _a, ...details } = p
      if (Object.keys(details).length) await tx.update(profiles).set({ ...details, updated_at: new Date() }).where(eq(profiles.id, s.id))
      return studentProfile(tx, s.id)
    })
  })

  // The first visit: everything here is required (see needsSetup).
  const word = (missing: string) => z.string(missing).trim().min(1, missing).max(59).transform((v) => v.replace(/\s+/g, " "))
  const setup = z.object({ first_name: word("Enter your first name."), last_name: word("Enter your last name."), phone: z.string("Enter your phone number.").max(40), avatar_url: z.string("Add your photo.").max(400) }).strict()

  app.post("/api/student/setup", async (req) => {
    const s = me(req), p = parse(setup, req.body), phone = phoneNumber(p.phone)
    await ownPhoto(ctx, s, p.avatar_url)
    return db.transaction(async (tx) => {
      await tx.update(users).set({ full_name: `${p.first_name} ${p.last_name}`, avatar_url: p.avatar_url, updated_at: new Date() }).where(eq(users.id, s.id))
      await tx.update(profiles).set({ phone, updated_at: new Date() }).where(eq(profiles.id, s.id))
      invalidateUserCache(s.id)
      return studentProfile(tx, s.id)
    })
  })

  app.post("/api/student/enrollments", async (req) => {
    const s = me(req)
    const input = parse(z.object({ course_id: z.string().min(1).max(100).optional(), offer_id: z.string().min(1).optional() }).refine(v => v.course_id || v.offer_id, "Choose an offer"), req.body)
    return db.transaction(async tx => {
      const offer = await enrollFree(tx, s.id, { courseId: input.course_id, offerId: input.offer_id })
      const courseId = offer.course_id
      if (!courseId) throw forbidden("Choose a published self-paced offer")
      const [row] = await tx.select().from(enrollments).where(and(eq(enrollments.student_id, s.id), eq(enrollments.course_id, courseId)))
      return { enrolled_at: row.enrolled_at, offer_id: offer.id }
    })
  })

  // The lesson player calls this when a lesson is shown; only an opened lesson can be marked complete.
  app.post<{ Params: { id: string } }>("/api/student/lessons/:id/open", async (req) => {
    const s = me(req)
    const l = await db.query.lessons.findFirst({ where: eq(lessons.id, req.params.id) })
    if (!l || l.archived_at) throw notFound("Lesson not found.")
    await requireEntitlement(db, s.id, l.course_id)
    await db.insert(lesson_opens).values({ student_id: s.id, lesson_id: l.id }).onConflictDoNothing()
    return { ok: true }
  })

  // Progress is a learning fact. Credential issuance runs separately through the policy service.
  app.post<{ Params: { id: string } }>("/api/student/lessons/:id/complete", async (req) => {
    const s = me(req)
    const { done } = parse(z.object({ done: z.boolean().default(true) }), req.body ?? {})
    const tz = ctx.config.CAMPUS_TZ
    return db.transaction(async (tx) => {
      const l = await tx.query.lessons.findFirst({ where: eq(lessons.id, req.params.id) })
      if (!l || l.archived_at) throw notFound("Lesson not found.")
      await requireEntitlement(tx, s.id, l.course_id)
      await lockAcademicRecord(tx,s.id,l.course_id)
      const today = localDay(new Date(), tz)
      if (done) {
        const [opened] = await tx.select().from(lesson_opens).where(and(eq(lesson_opens.student_id, s.id), eq(lesson_opens.lesson_id, l.id)))
        if (!opened) throw conflict("Open the lesson before marking it complete.")
        const [added] = await tx.insert(lesson_progress).values({ student_id: s.id, lesson_id: l.id, course_id: l.course_id }).onConflictDoNothing().returning()
        if (added) {
          await tx
            .insert(study_activity)
            .values({ student_id: s.id, day: today, lessons: 1 })
            .onConflictDoUpdate({ target: [study_activity.student_id, study_activity.day], set: { lessons: sql`${study_activity.lessons} + 1` } })
        }
      } else {
        const [removed] = await tx.delete(lesson_progress).where(and(eq(lesson_progress.student_id, s.id), eq(lesson_progress.lesson_id, l.id))).returning()
        // Undoing a lesson completed today takes it back off today's count. Minutes are real active time (the ping), so they stay.
        if (removed && localDay(removed.completed_at, tz) === today) {
          await tx
            .update(study_activity)
            .set({ lessons: sql`greatest(0, ${study_activity.lessons} - 1)` })
            .where(and(eq(study_activity.student_id, s.id), eq(study_activity.day, today)))
        }
      }
      const [[{ total }], [{ completed }]] = await Promise.all([
        tx.select({ total: count() }).from(lessons).where(and(eq(lessons.course_id, l.course_id), sql`${lessons.archived_at} is null`)),
        tx.select({ completed: count() }).from(lesson_progress).innerJoin(lessons, eq(lessons.id, lesson_progress.lesson_id)).where(and(eq(lesson_progress.student_id, s.id), eq(lesson_progress.course_id, l.course_id), sql`${lessons.archived_at} is null`)),
      ])
      await enqueueCompletion(tx,s.id,l.course_id)
      return { course_id: l.course_id, completed, total, certificate: null, completion_check_queued: true }
    })
  })

  const submission = z.object({
    repo_url: z.string().max(400).nullish(),
    comments: z.string().max(4000, "Keep notes for the evaluator under 4,000 characters.").nullish(),
    file_key: z.string().max(400).nullish(),
    file_name: z.string().max(400).nullish(),
    file_size: z.string().max(40).nullish(),
  })

  app.post<{ Params: { id: string } }>("/api/student/assignments/:id/submission", async (req) => {
    const s = me(req)
    const b = parse(submission, req.body)
    const repo = trimmed(b.repo_url)
    const comments = trimmed(b.comments)
    if (repo && !/^https:\/\/(www\.)?github\.com\/[^/\s]+\/[^/\s]+/.test(repo)) throw badRequest("Use a GitHub link like https://github.com/you/project")
    const fileKey = await ownObject(ctx, s, "submissions", b.file_key)
    return db.transaction(async (tx) => {
      const a = await tx.query.assignments.findFirst({ where: eq(assignments.id, req.params.id) })
      if (!a) throw notFound("Assignment not found.")
      await requireEntitlement(tx, s.id, a.course_id)
      const access=await assessmentAccess(tx,s.id,"assignment",a.id)
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'submission:'+s.id+':'+a.id}))`)
      const [prev]=await tx.select().from(assignment_submissions).where(and(eq(assignment_submissions.student_id,s.id),eq(assignment_submissions.assignment_id,a.id))).orderBy(desc(assignment_submissions.attempt_number)).limit(1)
      if(prev?.status==="Graded"&&prev.attempt_number>=access.offering.max_attempts)throw badRequest("This assignment has already been graded and all attempts are used.","graded")
      if(access.offering.context!=="legacy"&&((access.available&&new Date()<access.available)||(access.due&&new Date()>access.due)))throw badRequest("This assessment is outside its submission window")
      const attempt=prev?.status==="Graded"?prev.attempt_number+1:prev?.attempt_number??1
      if (prev?.status === "Under Review") throw badRequest("An evaluator is reviewing this submission, so it can't be changed now.", "under_review")
      if (!repo && !fileKey && (prev?.status === "Graded" || !prev?.file_path)) throw badRequest("Add a repository link or attach a file.")
      const now = new Date()
      const fileName = fileKey ? (b.file_name ?? "").slice(0, 200) || null : null
      const fileSize = fileKey ? (b.file_size ?? "").slice(0, 40) || null : null
      // A resubmission replaces the link and notes; the earlier file stays unless a new one is attached.
      const [row] = await tx
        .insert(assignment_submissions)
        .values({ student_id: s.id, assignment_id: a.id, attempt_number: attempt, repo_url: repo, comments, file_path: fileKey, file_name: fileName, file_size: fileSize, submitted_at: now })
        .onConflictDoUpdate({
          target: [assignment_submissions.student_id, assignment_submissions.assignment_id, assignment_submissions.attempt_number],
          set: {
            repo_url: repo,
            comments,
            file_path: fileKey ?? sql`${assignment_submissions.file_path}`,
            file_name: fileKey ? fileName : sql`${assignment_submissions.file_name}`,
            file_size: fileKey ? fileSize : sql`${assignment_submissions.file_size}`,
            status: "Submitted",
            submitted_at: now,
          },
        })
        .returning()
      await notify(tx, s.id, "assessment", "Submission received", `${a.title} was submitted for evaluation.`, "assessments")
      await publishRealtime(tx,"evaluators", "new-submission", {
        assignmentId: a.id,
        assignmentTitle: a.title,
        studentId: s.id,
        submittedAt: now,
      })
      await publishRealtime(tx,"notifications", "submission", {
        title: "Assignment Submitted",
        message: `${s.full_name} submitted ${a.title}`,
      })
      return row
    })
  })

  app.post<{ Params: { id: string } }>("/api/student/lessons/:id/playback", async req => lessonPlayback(ctx, me(req), req.params.id))

  app.get<{ Params: { id: string } }>("/api/student/courses/:id/materials", async (req) => {
    await assertCourseAccess(db, me(req), req.params.id)
    const rows = await db.select().from(course_materials).where(eq(course_materials.course_id, req.params.id)).orderBy(asc(course_materials.position))
    return Promise.all(rows.map(async (row) => {
      if (!row.url?.startsWith("/api/files/materials/")) return row
      const key = mediaKey(row.url, "materials")
      return { ...row, url: key && row.is_available ? await signedMedia(ctx, key) : null }
    }))
  })

  /* -------------------------------- Course Q&A -------------------------------- */

  app.get<{ Params: { id: string } }>("/api/student/courses/:id/questions", async (req) => {
    const s = me(req)
    await assertCourseAccess(db, s, req.params.id)
    const [questions, votes] = await Promise.all([
      db.select().from(course_questions).where(eq(course_questions.course_id, req.params.id)).orderBy(desc(course_questions.created_at)),
      db
        .select({ question_id: course_question_votes.question_id })
        .from(course_question_votes)
        .innerJoin(course_questions, eq(course_questions.id, course_question_votes.question_id))
        .where(and(eq(course_question_votes.student_id, s.id), eq(course_questions.course_id, req.params.id))),
    ])
    return { questions, voted: votes.map((v) => v.question_id) }
  })

  app.post<{ Params: { id: string } }>("/api/student/courses/:id/questions", async (req) => {
    const s = me(req)
    const { body } = parse(z.object({ body: z.string().trim().min(1, "Write your question.").max(2000) }), req.body)
    const c = await db.query.courses.findFirst({ where: eq(courses.id, req.params.id) })
    if (!c) throw notFound("Course not found.")
    await assertCourseAccess(db, s, c.id)
    const [row] = await db.insert(course_questions).values({ course_id: c.id, body, author_id: s.id, author_name: s.full_name, author_avatar: s.avatar_url }).returning()
    return row
  })

  app.put<{ Params: { id: string } }>("/api/student/questions/:id/vote", async (req) => {
    const s = me(req)
    const { on } = parse(z.object({ on: z.boolean() }), req.body)
    return db.transaction(async (tx) => {
      const q = await tx.query.course_questions.findFirst({ where: eq(course_questions.id, req.params.id) })
      if (!q) throw notFound("Question not found.")
      await assertCourseAccess(tx, s, q.course_id)
      if (on) {
        const [added] = await tx.insert(course_question_votes).values({ question_id: q.id, student_id: s.id }).onConflictDoNothing().returning()
        if (added) await tx.update(course_questions).set({ vote_count: sql`${course_questions.vote_count} + 1` }).where(eq(course_questions.id, q.id))
      } else {
        const [removed] = await tx.delete(course_question_votes).where(and(eq(course_question_votes.question_id, q.id), eq(course_question_votes.student_id, s.id))).returning()
        if (removed) await tx.update(course_questions).set({ vote_count: sql`greatest(0, ${course_questions.vote_count} - 1)` }).where(eq(course_questions.id, q.id))
      }
      return { on }
    })
  })

  app.delete<{ Params: { id: string } }>("/api/student/questions/:id", async (req, reply) => {
    const s = me(req)
    const [gone] = await db.delete(course_questions).where(and(eq(course_questions.id, req.params.id), eq(course_questions.author_id, s.id))).returning({ id: course_questions.id })
    if (!gone) throw notFound("Question not found.")
    return reply.code(204).send()
  })
}
