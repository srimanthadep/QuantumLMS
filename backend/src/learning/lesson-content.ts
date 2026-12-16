import { execFile } from "node:child_process"
import { randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { and, desc, eq, sql } from "drizzle-orm"
import type { FastifyInstance } from "fastify"
import { z } from "zod"
import type { AppContext } from "../context.js"
import { assertCourseAccess } from "../auth/access.js"
import { code_submissions, courses, lessons } from "../db/schema.js"
import { slug } from "../storage/storage.js"
import { AppError, badRequest, forbidden, notFound } from "../errors.js"
import { authenticate, me, parse } from "../http.js"
import { contentChanged, lessonLength, lockCourse, snapshotLesson } from "./content.js"

/**
 * Slides, notes and code lessons.
 * - Slides: a PDF, or a PowerPoint file the server converts to PDF with LibreOffice. Students page through it as a slideshow.
 * - Notes: an HTML document students read in a sandboxed frame, so its own scripts (quizzes, widgets) work but can't reach the app.
 * - Code: a statement, starter code and an optional solution. Student code runs in their browser; submissions store the code and
 *   the check results the browser reported (shortcut: results are self-reported, so a determined student could fake a pass;
 *   upgrade to a server-side runner if grades depend on it).
 */

const MAX_FILE_BYTES = 60 * 1024 * 1024
const MAX_HTML_BYTES = 15 * 1024 * 1024
const CONVERT_TIMEOUT_MS = 180_000

export interface LessonContent {
  file_name?: string
  converted_from?: string
  statement?: string
  starter?: string
  solution?: string
  language?: "python"
}

const codeInput = z.object({
  statement: z.string().max(100_000).default(""),
  starter: z.string().max(300_000).default(""),
  solution: z.string().max(300_000).default(""),
})

const resultsInput = z.object({
  code: z.string().min(1).max(300_000),
  results: z.object({
    checks: z.array(z.object({ name: z.string().max(200), status: z.enum(["ok", "todo", "fail", "error"]), message: z.string().max(2000).optional() })).max(200),
    output: z.string().max(50_000).optional(),
  }),
})

/** soffice on PATH, LIBREOFFICE_PATH, or the default Windows/macOS install location. */
function sofficePath(): string | null {
  const candidates = [
    process.env.LIBREOFFICE_PATH,
    "C:\\Program Files\\LibreOffice\\program\\soffice.exe",
    "C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe",
    "/Applications/LibreOffice.app/Contents/MacOS/soffice",
    "/usr/bin/soffice",
    "/usr/bin/libreoffice",
  ].filter(Boolean) as string[]
  return candidates.find((p) => existsSync(p)) ?? null
}

let converting: Promise<unknown> = Promise.resolve()

/** PowerPoint to PDF through LibreOffice, one conversion at a time (each one is a heavy process). */
export async function convertToPdf(data: Buffer, ext: string): Promise<Buffer> {
  const soffice = sofficePath()
  if (!soffice) throw new AppError(422, "converter_missing", "PowerPoint files need LibreOffice on the server to become slides. Install LibreOffice, or export the deck as PDF (File > Save as PDF) and upload that.")
  const run = converting.then(async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "qlms-slides-"))
    try {
      const input = path.join(dir, `deck${ext}`)
      await writeFile(input, data)
      // A private profile directory lets conversions run even while LibreOffice is open on the desktop.
      const profile = `-env:UserInstallation=file:///${path.join(dir, "profile").replace(/\\/g, "/")}`
      await new Promise<void>((resolve, reject) =>
        execFile(soffice, [profile, "--headless", "--convert-to", "pdf", "--outdir", dir, input], { timeout: CONVERT_TIMEOUT_MS, windowsHide: true }, (err) => (err ? reject(err) : resolve())),
      )
      const pdf = await readFile(path.join(dir, "deck.pdf")).catch(() => null)
      if (!pdf || !isPdf(pdf)) throw new AppError(422, "conversion_failed", "This presentation couldn't be converted. Export it as PDF and upload that instead.")
      return pdf
    } catch (e) {
      if (e instanceof AppError) throw e
      throw new AppError(422, "conversion_failed", "This presentation couldn't be converted. Export it as PDF and upload that instead.")
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {})
    }
  })
  converting = run.catch(() => {})
  return run
}

const isPdf = (b: Buffer) => b.subarray(0, 5).toString("latin1") === "%PDF-"

/** Page count from the PDF's page objects; good enough to estimate a minute per slide. */
export const pdfPages = (b: Buffer) => (b.toString("latin1").match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length

/** Reading time for an HTML page: visible words at 200 a minute. */
export function readingSeconds(html: string) {
  const text = html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ")
  return (text.split(/\s+/).filter(Boolean).length / 200) * 60
}

/** Admin: upload slides or notes, and edit code lessons. */
async function adminRoutes(app: FastifyInstance, ctx: AppContext) {
  const db = ctx.db

  const lessonIn = async (courseId: string, lessonId: string) => {
    const [row] = await db.select().from(lessons).where(and(eq(lessons.id, lessonId), eq(lessons.course_id, courseId)))
    if (!row || row.archived_at) throw notFound("Lesson not found")
    return row
  }

  // Raw bytes for every content type, so PDFs, decks and HTML all arrive untouched.
  await app.register(async (scope) => {
    scope.removeAllContentTypeParsers()
    scope.addContentTypeParser("*", { parseAs: "buffer", bodyLimit: MAX_FILE_BYTES }, (_req, body, done) => done(null, body))
    scope.post<{ Params: { id: string; lessonId: string }; Querystring: { filename?: string } }>("/courses/:id/lessons/:lessonId/content", async (req) => {
      const lesson = await lessonIn(req.params.id, req.params.lessonId)
      const body = req.body as unknown
      if (!Buffer.isBuffer(body) || !body.length) throw badRequest("Choose a file to upload.")
      const fileName = String(req.query.filename ?? "").replace(/[^\w.\- ()]/g, "_").slice(0, 200) || "upload"
      const ext = path.extname(fileName).toLowerCase()
      let data: Buffer, stored: "pdf" | "html", contentType: string
      let convertedFrom: string | undefined
      if (lesson.type === "slides") {
        if (ext === ".pdf") {
          if (!isPdf(body)) throw badRequest("That file isn't a valid PDF.")
          data = body
        } else if (ext === ".pptx" || ext === ".ppt" || ext === ".odp") {
          data = await convertToPdf(body, ext)
          convertedFrom = ext.slice(1)
        } else throw badRequest("Slides must be a PDF or a PowerPoint file (.pptx, .ppt).")
        stored = "pdf"
        contentType = "application/pdf"
      } else if (lesson.type === "notes") {
        if (ext !== ".html" && ext !== ".htm") throw badRequest("Notes must be an HTML file (.html).")
        if (body.length > MAX_HTML_BYTES) throw badRequest("Notes must be 15 MB or smaller.")
        data = body
        stored = "html"
        contentType = "text/html; charset=utf-8"
      } else throw badRequest("Only slides and notes lessons take a file. Change the lesson type first.")

      // Readable: lessons/<course>/<lesson>/<file name>-<time>.pdf. The time keeps a replacement from reusing the old name.
      const [course] = await db.select({ title: courses.title }).from(courses).where(eq(courses.id, lesson.course_id))
      const key = `lessons/${slug(course?.title ?? lesson.course_id) || "course"}/${slug(lesson.title) || "lesson"}/${slug(fileName.replace(/\.[^.]*$/, "")) || "file"}-${Date.now().toString(36)}.${stored}`
      await ctx.storage.put(key, data, contentType)
      const previous = lesson.content_key
      const updated = await db.transaction(async (tx) => {
        await lockCourse(tx, lesson.course_id)
        const [current] = await tx.select().from(lessons).where(eq(lessons.id, lesson.id))
        await snapshotLesson(tx, current, me(req).id, "replace-content")
        const content: LessonContent = { ...((current.content ?? {}) as LessonContent), file_name: fileName, converted_from: convertedFrom }
        // Slides take about a minute each; notes take their reading time.
        const length = lessonLength(stored === "pdf" ? Math.max(1, pdfPages(data)) * 60 : readingSeconds(data.toString("utf8")))
        const [row] = await tx.update(lessons).set({ content_key: key, content, ...length }).where(eq(lessons.id, lesson.id)).returning()
        await contentChanged(tx, lesson.course_id, me(req).id, "lesson.content")
        return row
      })
      if (previous && previous !== key) await ctx.storage.remove([previous]).catch(() => {})
      return { ok: true, lesson: { id: updated.id, type: updated.type, content: updated.content, has_file: true } }
    })
  })

  app.put<{ Params: { id: string; lessonId: string } }>("/courses/:id/lessons/:lessonId/code", async (req) => {
    const lesson = await lessonIn(req.params.id, req.params.lessonId)
    if (lesson.type !== "code") throw badRequest("This lesson isn't a code lesson.")
    const b = parse(codeInput, req.body)
    const updated = await db.transaction(async (tx) => {
      await lockCourse(tx, lesson.course_id)
      await snapshotLesson(tx, lesson, me(req).id, "edit-code")
      const content: LessonContent = { ...((lesson.content ?? {}) as LessonContent), ...b, language: "python" }
      const [row] = await tx.update(lessons).set({ content }).where(eq(lessons.id, lesson.id)).returning()
      await contentChanged(tx, lesson.course_id, me(req).id, "lesson.content")
      return row
    })
    return { ok: true, lesson: { id: updated.id, type: updated.type, content: updated.content } }
  })

  // The author's view of a lesson's content, solution included.
  app.get<{ Params: { id: string; lessonId: string } }>("/courses/:id/lessons/:lessonId/content", async (req) => {
    const lesson = await lessonIn(req.params.id, req.params.lessonId)
    return { type: lesson.type, content: lesson.content ?? {}, has_file: Boolean(lesson.content_key) }
  })

  // Each student's latest submission and best score on a code lesson.
  app.get<{ Params: { id: string; lessonId: string } }>("/courses/:id/lessons/:lessonId/submissions", async (req) => {
    await lessonIn(req.params.id, req.params.lessonId)
    const rows = await db.execute(sql`
      select distinct on (s.student_id) s.id, s.student_id, u.full_name as student_name, u.email, s.passed, s.total, s.created_at, s.code,
        (select max(x.passed) from lms.code_submissions x where x.lesson_id = s.lesson_id and x.student_id = s.student_id)::int as best,
        (select count(*) from lms.code_submissions x where x.lesson_id = s.lesson_id and x.student_id = s.student_id)::int as attempts
      from lms.code_submissions s join lms.users u on u.id = s.student_id
      where s.lesson_id = ${req.params.lessonId}
      order by s.student_id, s.created_at desc`)
    return { submissions: rows.rows }
  })
}

/** Anyone with access to the course: read a lesson's content; students submit code. */
async function viewerRoutes(app: FastifyInstance, ctx: AppContext) {
  const db = ctx.db
  app.addHook("preHandler", authenticate(ctx))

  const readable = async (req: { params: { id: string } }, u: ReturnType<typeof me>) => {
    const [lesson] = await db.select().from(lessons).where(eq(lessons.id, req.params.id))
    if (!lesson || lesson.archived_at) throw notFound("Lesson not found")
    await assertCourseAccess(db, u, lesson.course_id)
    return lesson
  }

  app.get<{ Params: { id: string } }>("/lessons/:id/content", async (req) => {
    const u = me(req)
    const lesson = await readable(req, u)
    const content = (lesson.content ?? {}) as LessonContent
    if (lesson.type === "slides") return { type: "slides", file_name: content.file_name ?? null, has_file: Boolean(lesson.content_key) }
    if (lesson.type === "notes") {
      if (!lesson.content_key) return { type: "notes", html: null }
      const file = await ctx.storage.read(lesson.content_key, MAX_HTML_BYTES)
      return { type: "notes", file_name: content.file_name ?? null, html: file ? file.data.toString("utf8") : null }
    }
    if (lesson.type === "code") {
      const submissions = u.role === "Student"
        ? await db.select({ id: code_submissions.id, code: code_submissions.code, results: code_submissions.results, passed: code_submissions.passed, total: code_submissions.total, created_at: code_submissions.created_at })
          .from(code_submissions).where(and(eq(code_submissions.lesson_id, lesson.id), eq(code_submissions.student_id, u.id))).orderBy(desc(code_submissions.created_at)).limit(20)
        : []
      // The solution stays with authors.
      return { type: "code", language: "python", statement: content.statement ?? "", starter: content.starter ?? "", submissions }
    }
    throw badRequest("This lesson has no slides, notes or code.")
  })

  // The slides PDF, streamed through the API so the viewer needs no storage CORS rules.
  app.get<{ Params: { id: string } }>("/lessons/:id/file", async (req, reply) => {
    const lesson = await readable(req, me(req))
    if (lesson.type !== "slides" || !lesson.content_key) throw notFound("No slides uploaded yet")
    // Each upload gets a new key, so the key names this exact file. Browsers keep it a few minutes, then revalidate.
    const etag = `"${lesson.content_key.split("/").pop()}"`
    reply.header("Cache-Control", "private, max-age=300").header("ETag", etag)
    if (req.headers["if-none-match"] === etag) return reply.code(304).send()
    const missing = () => notFound("The slides file is missing. Ask your instructor to upload it again.")
    reply.header("Content-Type", "application/pdf")
    if (!ctx.storage.stream) {
      const file = await ctx.storage.read(lesson.content_key, MAX_FILE_BYTES)
      if (!file) throw missing()
      return reply.send(file.data)
    }
    const file = await ctx.storage.stream(lesson.content_key)
    if (!file) throw missing()
    if (file.contentLength !== undefined) reply.header("Content-Length", String(file.contentLength))
    return reply.send(file.stream)
  })

  app.post<{ Params: { id: string } }>("/lessons/:id/submissions", async (req) => {
    const u = me(req)
    if (u.role !== "Student") throw forbidden("Only students submit code.")
    const lesson = await readable(req, u)
    if (lesson.type !== "code") throw badRequest("This lesson doesn't take code submissions.")
    const b = parse(resultsInput, req.body)
    const total = b.results.checks.length
    const passed = b.results.checks.filter((c) => c.status === "ok").length
    const [row] = await db.insert(code_submissions).values({ id: randomUUID(), lesson_id: lesson.id, student_id: u.id, code: b.code, results: b.results, passed, total })
      .returning({ id: code_submissions.id, passed: code_submissions.passed, total: code_submissions.total, created_at: code_submissions.created_at })
    return { submission: { ...row, code: b.code, results: b.results } }
  })
}

export async function lessonContentModule(app: FastifyInstance, ctx: AppContext) {
  await app.register(async (scope) => {
    scope.addHook("preHandler", authenticate(ctx, ["Admin", "Super Admin"]))
    await adminRoutes(scope, ctx)
  }, { prefix: "/api/admin" })
  await app.register(async (scope) => viewerRoutes(scope, ctx), { prefix: "/api" })
}
