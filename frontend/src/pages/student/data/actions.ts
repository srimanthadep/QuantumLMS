import { api, ApiError, uploadFile as upload, type Json, type Tables } from "@/lib/api"
import type { AssessmentAttempt, AssessmentQuestion } from "../studentTypes"
import { toAttempt, type AttemptRow, type Profile } from "./core"
import type { CertificateRow } from "./grades"

/* --------------------------------- Courses -------------------------------- */

export async function enroll(courseId: string): Promise<string> {
  const row = await api.post<{ enrolled_at: string }>("/student/enrollments", { course_id: courseId }, "Enrolling failed. Try again.")
  return row.enrolled_at
}

export interface LessonResult {
  course_id: string
  completed: number
  total: number
  certificate: CertificateRow | null
}

/** Records that the learner opened a lesson; the server only lets opened lessons be completed. */
export async function openLesson(lessonId: string): Promise<void> {
  await api.post(`/student/lessons/${encodeURIComponent(lessonId)}/open`, {})
}

export async function setLessonComplete(lessonId: string, done: boolean): Promise<LessonResult> {
  return api.post<LessonResult>(`/student/lessons/${encodeURIComponent(lessonId)}/complete`, { done }, "Your progress couldn't be saved.")
}

/* ------------------------------- Assignments ------------------------------ */

export const MAX_SUBMISSION_BYTES = 50 * 1024 * 1024

export function fileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export interface SubmissionInput {
  repoUrl?: string
  comments?: string
  file?: File | null
}

export async function submitAssignment(_uid: string, assignmentId: string, input: SubmissionInput): Promise<Tables<"assignment_submissions">> {
  let fileKey: string | undefined
  if (input.file) {
    if (input.file.size > MAX_SUBMISSION_BYTES) throw new ApiError("Files can be up to 50 MB.")
    fileKey = await upload("submissions", assignmentId, input.file)
  }
  return api.post<Tables<"assignment_submissions">>(
    `/student/assignments/${encodeURIComponent(assignmentId)}/submission`,
    {
      repo_url: input.repoUrl?.trim() || undefined,
      comments: input.comments?.trim() || undefined,
      file_key: fileKey,
      file_name: input.file?.name,
      file_size: input.file ? fileSize(input.file.size) : undefined,
    },
    "Your submission couldn't be saved.",
  )
}

/* --------------------------------- Quizzes -------------------------------- */

export interface QuizQuestion {
  position: number
  question: string
  options: string[]
  topic?: string
  difficulty?: "Easy" | "Medium" | "Hard"
}

export interface LiveQuiz {
  attemptId: string
  attemptNumber: number
  /** Deadline in this device's clock (corrected for clock skew). */
  deadline: number
  answers: Record<number, number>
  questions: QuizQuestion[]
}

function answersFrom(json: unknown): Record<number, number> {
  const out: Record<number, number> = {}
  if (json && typeof json === "object" && !Array.isArray(json)) for (const [k, v] of Object.entries(json)) if (typeof v === "number") out[Number(k)] = v
  return out
}

interface QuestionJson {
  position: number
  question: string
  options: string[]
  topic: string | null
  difficulty: QuizQuestion["difficulty"] | null
  correct_index?: number
  explanation?: string
}

/** Starts the quiz (or resumes the running attempt). Questions arrive without answers. */
export async function startQuiz(quizId: string): Promise<LiveQuiz> {
  const requested = Date.now()
  const p = await api.post<{ attempt_id: string; attempt_number: number; deadline_at: string; server_now: string; answers: Json; questions: QuestionJson[] }>(
    `/student/quizzes/${encodeURIComponent(quizId)}/start`,
    {},
    "The quiz couldn't be started.",
  )
  const received = Date.now()
  const offset = Date.parse(p.server_now) - (requested + received) / 2
  return {
    attemptId: p.attempt_id,
    attemptNumber: p.attempt_number,
    deadline: Date.parse(p.deadline_at) - offset,
    answers: answersFrom(p.answers),
    questions: p.questions.map((q) => ({ position: q.position, question: q.question, options: q.options, topic: q.topic ?? undefined, difficulty: q.difficulty ?? undefined })),
  }
}

const toJsonAnswers = (answers: Record<number, number>) => Object.fromEntries(Object.entries(answers).map(([k, v]) => [String(k), v]))

export async function saveQuizAnswers(attemptId: string, answers: Record<number, number>) {
  await api.put(`/student/quiz-attempts/${encodeURIComponent(attemptId)}/answers`, { answers: toJsonAnswers(answers) }, "Your answers couldn't be saved.")
}

export interface QuizReview {
  row: AttemptRow
  attempt: AssessmentAttempt
  questions: AssessmentQuestion[]
  /** False while the student still has attempts left and the quiz is open: the server withholds the answer key. */
  answersReleased: boolean
}

type ReviewJson = { attempt: AttemptRow; answers_released?: boolean; questions: QuestionJson[] }

function toReview(json: ReviewJson, uid: string, name?: string): QuizReview {
  return {
    row: json.attempt,
    attempt: toAttempt(json.attempt, uid, name),
    answersReleased: json.answers_released ?? json.questions.every((q) => q.correct_index !== undefined),
    questions: json.questions.map((q) => ({
      id: q.position,
      question: q.question,
      options: q.options,
      correctAnswer: q.correct_index ?? -1,
      explanation: q.explanation ?? "",
      topic: q.topic ?? undefined,
      difficulty: q.difficulty ?? undefined,
    })),
  }
}

export async function submitQuiz(uid: string, attemptId: string, answers: Record<number, number>, name?: string): Promise<QuizReview> {
  const res = await api.post<ReviewJson>(
    `/student/quiz-attempts/${encodeURIComponent(attemptId)}/submit`,
    { answers: toJsonAnswers(answers) },
    "The quiz couldn't be submitted. Your answers are saved; try again.",
  )
  return toReview(res, uid, name)
}

export async function getQuizReview(uid: string, attemptId: string, name?: string): Promise<QuizReview> {
  return toReview(await api.get<ReviewJson>(`/student/quiz-attempts/${encodeURIComponent(attemptId)}/review`, "The review couldn't be loaded."), uid, name)
}

/* --------------------------------- Profile -------------------------------- */

export type ProfilePatch = Partial<Pick<Profile, "full_name" | "phone" | "location" | "bio" | "avatar_url" | "notification_prefs" | "quiet_hours" | "ui_state">>

export async function updateProfile(_uid: string, patch: ProfilePatch): Promise<Profile> {
  return api.patch<Profile>("/student/profile", patch, "Your profile couldn't be saved.")
}

/** Phone cameras take far bigger photos than a profile needs, so the middle square is kept at this size. */
const PHOTO_PIXELS = 512

export async function squarePhoto(file: File): Promise<File> {
  const unreadable = () => new ApiError("That photo couldn't be opened. Use a JPG or PNG.")
  const image = await createImageBitmap(file).catch(() => { throw unreadable() })
  const side = Math.min(image.width, image.height), canvas = document.createElement("canvas")
  canvas.width = canvas.height = PHOTO_PIXELS
  const ctx = canvas.getContext("2d")!
  // JPEG has no transparency.
  ctx.fillStyle = "white"
  ctx.fillRect(0, 0, PHOTO_PIXELS, PHOTO_PIXELS)
  ctx.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, PHOTO_PIXELS, PHOTO_PIXELS)
  image.close()
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.88))
  if (!blob) throw unreadable()
  return new File([blob], "photo.jpg", { type: "image/jpeg" })
}

/** Uploads a profile photo and returns the URL to store as avatar_url. */
export async function uploadAvatar(file: File): Promise<string> {
  return `/api/files/${await upload("avatars", "profile", await squarePhoto(file))}`
}

/** The details every learner gives on their first visit. */
export async function saveSetup(details: { first_name: string; last_name: string; phone: string; avatar_url: string }): Promise<Profile> {
  return api.post<Profile>("/student/setup", details, "Your details couldn't be saved.")
}
