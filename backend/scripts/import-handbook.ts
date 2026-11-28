// Imports a handbook folder: one module per topic folder, each with a Slides placeholder (upload the deck later in the
// admin course page), the topic's HTML as interactive Notes, and its assignment as a Python coding exercise.
//
//   npx tsx --env-file=.env scripts/import-handbook.ts "<folder with topic folders>" [--course <course id>] [--title "<new course title>"]
//
// Without --course a new Draft course is created. Topics whose module title already exists in the course are skipped,
// so a rerun only adds what's missing.
import { randomUUID } from "node:crypto"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { and, eq, sql } from "drizzle-orm"
import { createStorage } from "../src/bootstrap.js"
import { loadConfig } from "../src/config.js"
import { createDb, createPool } from "../src/db/client.js"
import { course_modules, courses, lessons } from "../src/db/schema.js"

const args = process.argv.slice(2)
const flag = (name: string) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}
const root = args.find((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"))
if (!root || !existsSync(root)) {
  console.error('Usage: npx tsx --env-file=.env scripts/import-handbook.ts "<folder>" [--course <id>] [--title "<title>"]')
  process.exit(1)
}

const topics = readdirSync(root)
  .filter((d) => statSync(path.join(root, d)).isDirectory() && existsSync(path.join(root, d, "README.md")))
  .sort()
if (!topics.length) {
  console.error("No topic folders with a README.md found.")
  process.exit(1)
}

const read = (dir: string, file: string) => (existsSync(path.join(root, dir, file)) ? readFileSync(path.join(root, dir, file), "utf8") : "")

const config = loadConfig()
const pool = createPool({ ...config, DATABASE_POOL_MAX: 1 })
const db = createDb(pool)
const { storage } = createStorage(config)

try {
  let courseId = flag("--course")
  if (courseId) {
    const [c] = await db.select().from(courses).where(eq(courses.id, courseId))
    if (!c) throw new Error(`No course with id ${courseId}`)
  } else {
    const title = flag("--title") ?? "Neural Networks Handbook"
    courseId = `c-${Date.now().toString(36)}-${Math.floor(Math.random() * 1000)}`
    const [{ max }] = await db.select({ max: sql<number>`coalesce(max(${courses.position}), 0)::int` }).from(courses)
    await db.insert(courses).values({
      id: courseId,
      code: `NN-${Math.floor(100 + Math.random() * 899)}`,
      title,
      category: "Deep Learning",
      image: "/assets/course_ml.jpg",
      instructor: "Quantum School of AI",
      instructor_role: "Lead Instructor",
      description: "Neural networks from first principles to complete projects: slides, interactive notes and a hands-on Python exercise for every topic.",
      level: "Beginner",
      status: "Draft",
      position: max + 1,
    })
    console.log(`Created Draft course "${title}" (${courseId})`)
  }

  const existing = new Set((await db.select({ title: course_modules.title }).from(course_modules).where(eq(course_modules.course_id, courseId))).map((m) => m.title))
  let added = 0
  for (const dir of topics) {
    const readme = read(dir, "README.md")
    const heading = /^#\s+(.+)$/m.exec(readme)?.[1]?.trim() ?? dir
    if (existing.has(heading)) {
      console.log(`skip  ${heading} (already in the course)`)
      continue
    }
    const topicName = heading.replace(/^Topic\s+\d+:\s*/i, "")
    const project = /^##\s+Mini project:\s*(.+)$/m.exec(readme)?.[1]?.trim() ?? ""
    const htmlFile = readdirSync(path.join(root, dir)).find((f) => f.toLowerCase().endsWith(".html"))
    const notesHtml = htmlFile ? readFileSync(path.join(root, dir, htmlFile)) : null

    await db.transaction(async (tx) => {
      const [{ mpos }] = await tx.select({ mpos: sql<number>`coalesce(max(${course_modules.position}), 0)::int` }).from(course_modules).where(eq(course_modules.course_id, courseId!))
      const moduleId = randomUUID()
      await tx.insert(course_modules).values({ id: moduleId, course_id: courseId!, position: mpos + 1, title: heading, duration: "2 hours" })
      const [{ lpos }] = await tx.select({ lpos: sql<number>`coalesce(max(${lessons.position}), 0)::int` }).from(lessons).where(eq(lessons.course_id, courseId!))

      const slidesId = randomUUID(), notesId = randomUUID(), codeId = randomUUID()
      let notesKey: string | null = null
      if (notesHtml) {
        notesKey = `lessons/${courseId}/${notesId}/${randomUUID()}.html`
        await storage.put(notesKey, notesHtml, "text/html; charset=utf-8")
      }
      await tx.insert(lessons).values([
        { id: slidesId, course_id: courseId!, module_id: moduleId, position: lpos + 1, title: `Slides: ${topicName}`, type: "slides", duration: "20 mins", minutes: 20, summary: "The lecture deck for this topic." },
        { id: notesId, course_id: courseId!, module_id: moduleId, position: lpos + 2, title: `Notes: ${topicName}`, type: "notes", duration: "30 mins", minutes: 30, summary: "Interactive notes: read, try the widgets and check your understanding.", content_key: notesKey, content: htmlFile ? { file_name: htmlFile } : {} },
        { id: codeId, course_id: courseId!, module_id: moduleId, position: lpos + 3, title: `Assignment: ${topicName}`, type: "code", duration: "60 mins", minutes: 60, summary: project || "Hands-on Python exercise for this topic.",
          content: { language: "python", statement: readme, starter: read(dir, "assignment.py"), solution: read(dir, "solution.py") } },
      ])
    })
    added++
    console.log(`added ${heading}`)
  }
  await db.update(courses).set({ status: "Draft" }).where(and(eq(courses.id, courseId), sql`${courses.status} <> 'Archived'`))
  console.log(`\nDone: ${added} topic(s) added to ${courseId}. The course is in Draft; upload each topic's slides in Admin > Courses, then publish.`)
} finally {
  await pool.end()
}
