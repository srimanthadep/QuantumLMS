import { api, type Tables } from "@/lib/api"
import type { CertificateItem, CourseItem, GradeItem } from "../studentTypes"

/** A certificate as /student/grades sends it: an issued credential, or an enrolled course still in progress. */
export interface CertificateRow {
  id: string
  course_id: string | null
  title: string
  course_title: string
  issued_at: string | null
  expected_label: string | null
  credential_id: string | null
  grade: string | null
  skills: string[]
  status: "Earned" | "In Progress"
}

export interface GradesData {
  grades: GradeItem[]
  gpaHistory: { term: string; gpa: number }[]
  certificates: CertificateRow[]
}

export async function loadGrades(): Promise<GradesData> {
  const r = await api.get<{ grades: Tables<"grades">[]; gpa: { term: string; gpa: number }[]; certificates: CertificateRow[] }>("/student/grades")
  return {
    grades: r.grades.map((g) => ({
      id: g.id,
      courseCode: g.course_code,
      courseTitle: g.course_title,
      credits: g.credits,
      midterm: Number(g.midterm),
      assignments: Number(g.assignments),
      finalExam: Number(g.final_exam),
      totalScore: Number(g.total_score),
      letterGrade: g.letter_grade as GradeItem["letterGrade"],
      status: g.status as GradeItem["status"],
      term: g.term,
    })),
    gpaHistory: r.gpa.map((x) => ({ term: x.term, gpa: Number(x.gpa) })),
    certificates: r.certificates,
  }
}

const longDate = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })

/** Certificates with live progress for the ones still in progress (from the student's course progress). */
export function toCertificates(rows: CertificateRow[], courses: CourseItem[]): CertificateItem[] {
  const progress = new Map(courses.map((c) => [c.id, c.progress]))
  return rows.map((c) => {
    const earned = c.status === "Earned"
    const pct = c.course_id ? (progress.get(c.course_id) ?? 0) : 0
    return {
      id: c.id,
      courseId: c.course_id,
      title: c.title,
      course: c.course_title,
      issueDate: earned && c.issued_at ? longDate(c.issued_at) : (c.expected_label ?? "In progress"),
      issuedAt: earned ? c.issued_at : null,
      credentialId: c.credential_id ?? "Pending",
      grade: earned ? (c.grade ?? "Completed") : `In Progress (${pct}% Complete)`,
      skills: c.skills,
      status: earned ? "Earned" : "In Progress",
      progress: earned ? 100 : pct,
    }
  })
}

const POINTS: Record<GradeItem["letterGrade"], number> = { "A+": 4, A: 4, "A-": 3.7, "B+": 3.3, B: 3 }

/** Credit-weighted GPA of the given grades on a 4-point scale. */
export function gpaOf(grades: GradeItem[]): number | null {
  const credits = grades.reduce((s, g) => s + g.credits, 0)
  if (!credits) return null
  return Math.round((grades.reduce((s, g) => s + POINTS[g.letterGrade] * g.credits, 0) / credits) * 100) / 100
}

/** The public page that verifies a credential. */
export const verifyUrl = (credentialId: string) => `${window.location.origin}/verify/${encodeURIComponent(credentialId)}`
