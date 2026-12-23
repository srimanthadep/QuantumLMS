import type { AdminBatch, AdminCourse } from "@/data/adminStore"
import { resolveBatchTheme } from "@/pages/admin/views/batches/batchTheme"

/** One row of GET /api/teacher/batches. */
export interface TeacherBatchRow {
  id: string
  name: string
  course_id: string | null
  course_title: string | null
  course_code: string | null
  course_category: string | null
  lifecycle: string
  status: AdminBatch["status"]
  start_date: string
  end_date: string
  schedule: string
  timezone: string
  delivery_mode: AdminBatch["deliveryMode"]
  max_seats: number
  instructor: string
  instructor_avatar: string
  replay_delay_hours: number
  access_expiry_months: number
  meeting_url: string | null
  learners: number
  waitlisted: number
  sessions_upcoming: number
  teachers: string[]
  next_session: { id: string; title: string; starts_at: string; ends_at: string; status: string } | null
}

/** GET /api/teacher/batches/:id */
export interface TeacherBatchDetail {
  batch: Omit<TeacherBatchRow, "learners" | "waitlisted" | "teachers" | "next_session"> & {
    notes: string
    replay_enabled: boolean
    sessions_total: number
    sessions_held: number
    total_lessons: number
  }
  teachers: { id: string; name: string; email: string; avatar_url: string | null }[]
  students: {
    id: string
    name: string
    email: string
    avatar_url: string | null
    roll_number: string
    status: "Active" | "Waitlisted" | "At Risk" | "Paused" | "Completed"
    enrolled_at: string
    sessions_held: number
    sessions_attended: number
    completed_lessons: number
    last_activity: string | null
  }[]
}

/** The admin batch shape, so the teacher pages reuse the admin cards, timeline and labels. */
export function toAdminBatch(b: TeacherBatchDetail["batch"] | TeacherBatchRow, counts: { enrolled: number; waitlisted: number }): AdminBatch {
  return {
    id: b.id,
    name: b.name,
    courseId: b.course_id ?? "",
    courseCode: b.course_code ?? undefined,
    courseTitle: b.course_title ?? "",
    price: 0,
    instructor: b.instructor,
    instructorAvatar: b.instructor_avatar,
    startDate: b.start_date,
    endDate: b.end_date,
    schedule: b.schedule,
    timezone: b.timezone,
    enrolledSeats: counts.enrolled,
    waitlistedSeats: counts.waitlisted,
    maxSeats: b.max_seats,
    deliveryMode: b.delivery_mode,
    replayDelayHours: b.replay_delay_hours,
    accessExpiryMonths: b.access_expiry_months,
    meetingUrl: b.meeting_url,
    status: b.lifecycle === "Running" ? "Active" : b.lifecycle === "Completed" ? "Completed" : b.lifecycle === "Cancelled" ? "Archived" : "Upcoming",
    lifecycle: b.lifecycle,
  }
}

/** Cover art and colour for a batch, from its course's category (the admin card's theme). */
export const teacherBatchTheme = (batch: AdminBatch, category: string | null) =>
  resolveBatchTheme(batch, batch.courseId && category ? [{ id: batch.courseId, category } as AdminCourse] : [])
