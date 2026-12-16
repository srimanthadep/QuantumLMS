import { eq } from "drizzle-orm"
import type { FastifyInstance } from "fastify"
import { z } from "zod"
import type { AppContext } from "../context.js"
import { assertCourseAccess, isAdmin } from "../auth/access.js"
import { courses, lessons } from "../db/schema.js"
import { badRequest, forbidden, notFound } from "../errors.js"
import { authenticate, me, parse } from "../http.js"
import type { LessonContent } from "../learning/lesson-content.js"
import { invalidateCatalogCache } from "../modules/student/courses.js"
import { createGemini, htmlToText, rateLimiter, safeSvg, spendDailyBudget, type Gemini } from "./gemini.js"
import { slug } from "../storage/storage.js"

const BRAND = "Quantum School of AI, an online school for AI, machine learning and software engineering"

const ROLE_BRIEF: Record<string, string> = {
  Student: "a learner. Be a patient tutor: explain step by step, check understanding, and point to the next thing to practise. For graded work (assignments, quizzes, coding exercises) guide with hints and questions instead of handing over finished answers.",
  Teacher: "an instructor. Help plan lessons, explain topics, write feedback and draft announcements. Be concise and practical.",
  Evaluator: "an evaluator who grades submissions against rubrics. Help write fair, specific, kind feedback.",
  Support: "a support agent. Help draft clear, friendly replies and summarise issues.",
  Admin: "an administrator. Help write course copy, plan curricula and summarise information they paste.",
  "Super Admin": "an administrator. Help write course copy, plan curricula and summarise information they paste.",
}

const STAFF = ["Teacher", "Evaluator", "Admin", "Super Admin"] as const

/** AI helpers backed by Gemini. Every prompt is built here, so a browser only sends its own text and ids. */
export async function aiModule(app: FastifyInstance, ctx: AppContext) {
  const ai: Gemini = ctx.ai ?? createGemini(ctx.config.GEMINI_API_KEY, ctx.config.GEMINI_MODELS)
  const db = ctx.db
  const burst = rateLimiter(30, 10 * 60_000)
  const coverBurst = rateLimiter(6, 10 * 60_000)
  const caps = () => ({ total: ctx.config.AI_DAILY_REQUESTS, perUser: ctx.config.AI_USER_DAILY_REQUESTS })
  const budget = async (user: string) => { burst(user); await spendDailyBudget(db, user, caps()) }
  const coverBudget = async (user: string) => { coverBurst(user); await spendDailyBudget(db, user, caps()) }

  app.register(async (scope) => {
    scope.addHook("preHandler", authenticate(ctx))

    scope.get("/api/ai/status", async () => ({ enabled: ai.configured }))

    // Clover, the assistant in every portal. Knows the user's role and, when asked from a lesson, that lesson.
    scope.post("/api/ai/chat", async (req) => {
      const u = me(req)
      const b = parse(z.object({
        messages: z.array(z.object({ role: z.enum(["user", "model"]), text: z.string().trim().min(1).max(6000) })).min(1).max(30),
        lessonId: z.string().max(80).optional(),
      }), req.body)
      if (b.messages.at(-1)?.role !== "user") throw badRequest("The last message must be yours.")
      await budget(u.id)
      let lessonBrief = ""
      if (b.lessonId) {
        const lesson = await readableLesson(b.lessonId, u)
        lessonBrief = `\n\nThe user is studying this lesson right now:\n${await lessonText(lesson)}`
      }
      const system = `You are Clover, the AI assistant of ${BRAND}. You are talking to ${u.full_name || "a user"}, ${ROLE_BRIEF[u.role] ?? ROLE_BRIEF.Student}
You can't see the user's records or take actions in the app. Only mention that when the user asks for something that needs it, then suggest where in the app to look. Don't introduce yourself or greet; answer directly.
Answer in clear Markdown. Keep answers focused: short paragraphs, lists for steps, fenced code blocks for code.${lessonBrief}`
      const history = b.messages.slice(-12)
      const reply = await ai.generate({ system, prompt: history, temperature: 0.6, maxOutputTokens: 1500 })
      return { reply }
    })

    // A hint for a coding exercise. The model sees the reference solution so its hint is right, but is told never to reveal it.
    scope.post<{ Params: { id: string } }>("/api/ai/lessons/:id/hint", async (req) => {
      const u = me(req)
      const b = parse(z.object({ code: z.string().max(40_000), results: z.string().max(8000).default("") }), req.body)
      const lesson = await readableLesson(req.params.id, u)
      if (lesson.type !== "code") throw badRequest("Hints are for coding exercises.")
      await budget(u.id)
      const c = (lesson.content ?? {}) as LessonContent
      const system = `You are a coding tutor for ${BRAND}. Give ONE hint that moves the learner forward on this Python exercise.
Rules: never write the full solution or more than two lines of code; never quote the reference solution. Point at the specific bug or the next step, and explain the idea in plain words. Under 120 words, Markdown.`
      const prompt = `Exercise:\n${(c.statement ?? "").slice(0, 12_000)}\n\nReference solution (secret, never reveal):\n${(c.solution ?? "(none)").slice(0, 12_000)}\n\nLearner's code:\n\`\`\`python\n${b.code}\n\`\`\`\n\nLatest run results:\n${b.results || "(not run yet)"}`
      return { hint: await ai.generate({ system, prompt, temperature: 0.4, maxOutputTokens: 400 }) }
    })

    // Feedback drafts for teachers and evaluators, from the rubric, the score and the work itself.
    scope.post("/api/ai/feedback-draft", async (req) => {
      const u = me(req)
      if (!(STAFF as readonly string[]).includes(u.role)) throw forbidden()
      const b = parse(z.object({
        assessment: z.string().trim().min(1).max(300),
        learner: z.string().trim().max(120).default(""),
        score: z.number().optional(),
        maxScore: z.number().positive().optional(),
        criteria: z.array(z.object({ name: z.string().max(200), points: z.number().optional(), max: z.number().optional(), note: z.string().max(1000).default("") })).max(30).default([]),
        work: z.string().max(15_000).default(""),
        comments: z.array(z.string().max(1000)).max(40).default([]),
        current: z.string().max(4000).default(""),
      }), req.body)
      await budget(u.id)
      const system = `You write feedback on student work for ${BRAND}. Write as the grader, addressed to the learner by first name.
Structure: one line on what went well, then 2-3 specific improvements tied to the rubric, then one encouraging next step. Be specific to the work, kind and direct. Plain text, under 140 words, no headings.`
      const prompt = [
        `Assessment: ${b.assessment}`,
        b.learner && `Learner: ${b.learner}`,
        b.score !== undefined && `Score: ${b.score}${b.maxScore ? ` / ${b.maxScore}` : ""}`,
        b.criteria.length && `Rubric:\n${b.criteria.map((c) => `- ${c.name}: ${c.points ?? "?"}/${c.max ?? "?"}${c.note ? ` (${c.note})` : ""}`).join("\n")}`,
        b.comments.length && `Grader's inline comments:\n${b.comments.map((c) => `- ${c}`).join("\n")}`,
        b.work && `The work (excerpt):\n${b.work}`,
        b.current && `Grader's notes so far (keep their points):\n${b.current}`,
      ].filter(Boolean).join("\n\n")
      return { feedback: await ai.generate({ system, prompt, temperature: 0.5, maxOutputTokens: 500 }) }
    })

    // Support reply drafts from the ticket thread the agent is looking at.
    scope.post("/api/ai/support-reply", async (req) => {
      const u = me(req)
      if (!["Support", "Admin", "Super Admin"].includes(u.role)) throw forbidden()
      const b = parse(z.object({
        subject: z.string().max(300),
        category: z.string().max(80).default(""),
        thread: z.array(z.object({ from: z.enum(["learner", "agent"]), name: z.string().max(120).default(""), text: z.string().max(6000) })).min(1).max(40),
        current: z.string().max(4000).default(""),
      }), req.body)
      await budget(u.id)
      const system = `You draft replies for the support team of ${BRAND}. Write the agent's next reply to the learner: warm, clear, specific steps, no promises about refunds, grades or dates the agent hasn't confirmed. Sign off as "${u.full_name || "The support team"}". Plain text, under 160 words.`
      const prompt = `Ticket: ${b.subject}${b.category ? ` (${b.category})` : ""}\n\nThread, oldest first:\n${b.thread.map((m) => `${m.from === "learner" ? "Learner" : "Agent"}${m.name ? ` (${m.name})` : ""}: ${m.text}`).join("\n\n")}${b.current ? `\n\nThe agent's draft so far (improve it, keep its facts):\n${b.current}` : ""}`
      return { reply: await ai.generate({ system, prompt, temperature: 0.5, maxOutputTokens: 500 }) }
    })

    // Course copy for admins: a catalog description from the title, category and any notes.
    scope.post("/api/ai/course-description", async (req) => {
      const u = me(req)
      if (!isAdmin(u)) throw forbidden()
      const b = parse(z.object({ title: z.string().trim().min(2).max(200), category: z.string().max(80).default(""), level: z.string().max(40).default(""), notes: z.string().max(4000).default("") }), req.body)
      await budget(u.id)
      const system = `You write course catalog copy for ${BRAND}. Write a 2-3 sentence description (45-70 words): what learners build or can do by the end, who it's for, and the hands-on format. Confident and concrete, no hype words like "unlock" or "journey", no emojis. Plain text only.`
      const prompt = `Title: ${b.title}\nCategory: ${b.category}\nLevel: ${b.level}${b.notes ? `\nNotes from the admin:\n${b.notes}` : ""}`
      return { description: await ai.generate({ system, prompt, temperature: 0.7, maxOutputTokens: 300 }) }
    })

    // A generated cover: Gemini draws vector art for the course, which is checked, stored and set as the course image.
    scope.post<{ Params: { id: string } }>("/api/admin/courses/:id/ai-cover", async (req) => {
      const u = me(req)
      if (!isAdmin(u)) throw forbidden()
      const b = parse(z.object({ direction: z.string().trim().max(300).default("") }), req.body ?? {})
      const [course] = await db.select().from(courses).where(eq(courses.id, req.params.id))
      if (!course) throw notFound("Course not found.")
      await coverBudget(u.id)
      const system = `You are a senior visual designer. You make cover artwork for online courses as standalone SVG files.`
      const prompt = `Design premium abstract cover artwork for this online course.
Course: "${course.title}" (category: ${course.category}, level: ${course.level}).
About: ${(course.description || "").slice(0, 600)}
${b.direction ? `Art direction from the admin: ${b.direction}\n` : ""}
Return ONLY one SVG document: viewBox="0 0 1280 720" width="1280" height="720".
Style: modern and editorial; a rich dark background gradient; one strong accent colour that suits the topic; a clear visual metaphor for the subject built from geometric shapes (nodes, paths, grids, waves, orbits, glyph-like forms); depth through soft glows (feGaussianBlur) and a subtle grid or grain. Keep the bottom-left area calm and dark, because the title is placed there.
Rules: no text of any kind, no <text>, <foreignObject>, <image>, <script>, <a> or animation; no external references, URLs or event attributes; only shapes, paths, gradients, patterns and filters. Under 14 KB.`
      let svg: string | null = null
      for (let attempt = 0; attempt < 2 && !svg; attempt++) {
        svg = safeSvg(await ai.generate({ system, prompt, temperature: 1, maxOutputTokens: 8192, timeoutMs: 90_000 }))
      }
      if (!svg) throw badRequest("The AI couldn't draw a usable cover this time. Try again.", "ai_cover_failed")
      const key = `covers/${slug(course.title) || "course"}-ai-${Date.now().toString(36)}.svg`
      await ctx.storage.put(key, Buffer.from(svg, "utf8"), "image/svg+xml")
      const image = `/api/files/${key}`
      await db.update(courses).set({ image }).where(eq(courses.id, course.id))
      invalidateCatalogCache()
      return { image }
    })
  })

  async function readableLesson(id: string, u: ReturnType<typeof me>) {
    const [lesson] = await db.select().from(lessons).where(eq(lessons.id, id))
    if (!lesson || lesson.archived_at) throw notFound("Lesson not found")
    await assertCourseAccess(db, u, lesson.course_id)
    return lesson
  }

  /** What the assistant should know about a lesson; code solutions stay out. */
  async function lessonText(lesson: typeof lessons.$inferSelect) {
    const c = (lesson.content ?? {}) as LessonContent
    const parts = [`Title: ${lesson.title}`, `Type: ${lesson.type}`, lesson.summary && `Summary: ${lesson.summary.slice(0, 3000)}`]
    if (lesson.type === "code") parts.push(`Exercise statement:\n${(c.statement ?? "").slice(0, 8000)}`)
    if (lesson.type === "notes" && lesson.content_key) {
      const file = await ctx.storage.read(lesson.content_key, 3 * 1024 * 1024)
      if (file) parts.push(`Lesson notes (text):\n${htmlToText(file.data.toString("utf8"), 8000)}`)
    }
    return parts.filter(Boolean).join("\n")
  }
}
