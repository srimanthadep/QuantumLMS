import { pgSchema, foreignKey, unique, check, uuid, text, integer, jsonb, boolean, timestamp, index, time, uniqueIndex, numeric, bigint, date, primaryKey } from "drizzle-orm/pg-core"
import { sql } from "drizzle-orm"
import { requestIp } from "../lib/requestIp.js"

/**
 * The whole data model: tables, constraints and indexes only. Every rule that needs code lives in the API.
 * Property names match the column names (snake_case), so rows reach the browser in the shape the pages expect.
 */

/** Every table lives in this schema. Supabase exposes "public" to its browser API, so nothing goes there. */
export const lms = pgSchema("lms")

export const ROLES = ["Student", "Teacher", "Evaluator", "Support", "Admin", "Super Admin"] as const
export type Role = (typeof ROLES)[number]

export const roll_number_seq = lms.sequence("roll_number_seq", { startWith: 100 })
export const ticket_number_seq = lms.sequence("ticket_number_seq", { startWith: 92146 })

/**
 * Every account. Amazon Cognito owns sign-in: auth_subject is the Cognito user id and username the name people sign in with,
 * both null for accounts without a sign-in. The role follows the user's Cognito group. One email can hold one account per role.
 * sessions_revoked_at is set by "sign out of all devices": access tokens issued at or before it are refused.
 */
export const users = lms.table("users", {
  id: uuid().primaryKey().defaultRandom().notNull(),
  auth_subject: text(),
  username: text(),
  disabled_at: timestamp({ withTimezone: true }),
  provisioning_state: text().notNull().default("active"),
  email: text().notNull(),
  full_name: text().notNull(),
  avatar_url: text(),
  role: text().default("Student").notNull(),
  is_demo: boolean().default(false).notNull(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
  updated_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
  last_seen_at: timestamp({ withTimezone: true, mode: "date" }),
  sessions_revoked_at: timestamp({ withTimezone: true, mode: "date" }),
  /** A teacher may share documents in class chat. Granted by an administrator; administrators always may. */
  can_share_files: boolean().default(false).notNull(),
}, (table) => [
  unique("users_auth_subject_key").on(table.auth_subject),
  unique("users_username_key").on(table.username),
  uniqueIndex("users_email_role_key").using("btree", sql`lower(${table.email})`, table.role),
  check("users_role_check", sql`role = ANY (ARRAY['Student'::text, 'Teacher'::text, 'Evaluator'::text, 'Support'::text, 'Admin'::text, 'Super Admin'::text])`),
  check("users_full_name_check", sql`(char_length(full_name) >= 1) AND (char_length(full_name) <= 120)`),
  check("users_avatar_url_check", sql`(avatar_url IS NULL) OR (avatar_url ~ '^(https://|/assets/|/api/files/)'::text)`),
]);

/** Runtime state that must survive restarts, such as the demo calendar anchor. */
export const app_state = lms.table("app_state", {
  key: text().primaryKey().notNull(),
  value: jsonb().notNull(),
  updated_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
});

/** Student details, one row per student user. Name, email and photo are on users. */
export const profiles = lms.table("profiles", {
  id: uuid().primaryKey().notNull(),
  headline: text().default('Learner').notNull(),
  roll_number: text().notNull(),
  phone: text().default("").notNull(),
  location: text().default("").notNull(),
  bio: text().default("").notNull(),
  program: text().default('Bachelor of Science in Artificial Intelligence').notNull(),
  batch: text().default('Class of 2027 · AI Engineering Cohort').notNull(),
  department: text().default('School of Computing & Machine Intelligence').notNull(),
  gpa: text().default('–').notNull(),
  credits_completed: integer().default(0).notNull(),
  total_credits: integer().default(60).notNull(),
  campus_address: text().default("").notNull(),
  emergency_contact: text().default("").notNull(),
  notification_prefs: jsonb().default({}).notNull(),
  quiet_hours: text().default('22-07').notNull(),
  ui_state: jsonb().default({}).notNull(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
  updated_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
      columns: [table.id],
      foreignColumns: [users.id],
      name: "profiles_id_fkey"
    }).onDelete("cascade"),
  unique("profiles_roll_number_key").on(table.roll_number),
  check("profiles_bio_check", sql`char_length(bio) <= 200`),
  check("profiles_location_check", sql`char_length(location) <= 120`),
  check("profiles_notification_prefs_check", sql`jsonb_typeof(notification_prefs) = 'object'::text`),
  check("profiles_phone_check", sql`char_length(phone) <= 40`),
  check("profiles_quiet_hours_check", sql`quiet_hours ~ '^(off|[0-9]{2}-[0-9]{2})$'::text`),
  check("profiles_ui_state_check", sql`(jsonb_typeof(ui_state) = 'object'::text) AND (pg_column_size(ui_state) < 8192)`),
]);

export const courses = lms.table("courses", {
  deleted_at: timestamp({ withTimezone: true }),
  id: text().primaryKey().notNull(),
  code: text().notNull(),
  title: text().notNull(),
  category: text().notNull(),
  image: text().default("").notNull(),
  instructor: text().notNull(),
  instructor_role: text().default("").notNull(),
  description: text().default("").notNull(),
  level: text().notNull(),
  credits: integer().default(0).notNull(),
  duration: text().default("").notNull(),
  progress_color: text().default("").notNull(),
  certificate_title: text(),
  certificate_skills: text().array().default(sql`'{}'::text[]`).notNull(),
  is_starter: boolean().default(false).notNull(),
  position: integer().default(0).notNull(),
  price: integer().default(39999).notNull(),
  /** Optional cap on self-paced enrollments. NULL means unlimited (the Coursera-style default). */
  capacity: integer(),
  status: text().default("Draft").notNull(),
}, (table) => [
  unique("courses_code_key").on(table.code),
  check("courses_credits_check", sql`credits >= 0`),
  check("courses_level_check", sql`level = ANY (ARRAY['Beginner'::text, 'Intermediate'::text, 'Advanced'::text])`),
  check("courses_price_check", sql`price >= 0`),
  check("courses_capacity_check", sql`capacity > 0`),
  check("courses_status_check", sql`status = ANY (ARRAY['Published'::text, 'Draft'::text, 'Archived'::text])`),
]);

export const course_modules = lms.table("course_modules", {
  archived_at: timestamp({ withTimezone: true }),
  id: text().primaryKey().notNull(),
  course_id: text().notNull(),
  position: integer().notNull(),
  title: text().notNull(),
  duration: text().default("").notNull(),
}, (table) => [
  foreignKey({
      columns: [table.course_id],
      foreignColumns: [courses.id],
      name: "course_modules_course_id_fkey"
    }).onDelete("cascade"),
  unique("course_modules_id_course_key").on(table.id, table.course_id),
  unique("course_modules_course_id_position_key").on(table.course_id, table.position),
]);

export const lessons = lms.table("lessons", {
  archived_at: timestamp({ withTimezone: true }),
  id: text().primaryKey().notNull(),
  module_id: text().notNull(),
  course_id: text().notNull(),
  position: integer().notNull(),
  title: text().notNull(),
  minutes: integer().default(0).notNull(),
  type: text().notNull(),
  summary: text().default("").notNull(),
  media_asset_id: text(),
  video_url: text(),
  video_qualities: jsonb().default({}),
  /** Storage key of a slides (PDF) or notes (HTML) lesson's file. */
  content_key: text(),
  /** Per-type details: file names for slides/notes; statement, starter and solution for code. */
  content: jsonb().default({}).notNull(),
}, (table) => [
  foreignKey({ columns: [table.module_id, table.course_id], foreignColumns: [course_modules.id, course_modules.course_id], name: "lessons_module_course_fkey" }).onDelete("cascade"),
  index("lessons_module_idx").using("btree", table.module_id),
  foreignKey({
      columns: [table.course_id],
      foreignColumns: [courses.id],
      name: "lessons_course_id_fkey"
    }).onDelete("cascade"),
  foreignKey({
      columns: [table.module_id],
      foreignColumns: [course_modules.id],
      name: "lessons_module_id_fkey"
    }).onDelete("cascade"),
  unique("lessons_course_id_position_key").on(table.course_id, table.position),
  check("lessons_minutes_check", sql`minutes >= 0`),
  check("lessons_type_check", sql`type = ANY (ARRAY['video'::text, 'reading'::text, 'slides'::text, 'notes'::text, 'code'::text])`),
]);

export const course_materials = lms.table("course_materials", {
  id: text().primaryKey().notNull(),
  course_id: text().notNull(),
  position: integer().default(0).notNull(),
  title: text().notNull(),
  type: text().notNull(),
  size: text().default("").notNull(),
  published_at: timestamp({ withTimezone: true, mode: "date" }),
  description: text().default("").notNull(),
  file_name: text(),
  url: text(),
  drive_url: text(),
  drive_id: text(),
  is_available: boolean().default(true).notNull(),
  error_message: text(),
  content: text(),
  mime_type: text(),
}, (table) => [
  index("course_materials_course_idx").using("btree", table.course_id, table.position),
  foreignKey({
      columns: [table.course_id],
      foreignColumns: [courses.id],
      name: "course_materials_course_id_fkey"
    }).onDelete("cascade"),
  check("course_materials_type_check", sql`type = ANY (ARRAY['PDF'::text, 'Code Notebook'::text, 'Dataset'::text, 'Slides'::text])`),
]);

export const assignments = lms.table("assignments", {
  id: text().primaryKey().notNull(),
  course_id: text().notNull(),
  title: text().notNull(),
  description: text().default("").notNull(),
  max_marks: integer().default(100).notNull(),
  priority: text().default('Normal').notNull(),
  due_at: timestamp({ withTimezone: true, mode: "date" }).notNull(),
}, (table) => [
  index("assignments_course_idx").using("btree", table.course_id),
  foreignKey({
      columns: [table.course_id],
      foreignColumns: [courses.id],
      name: "assignments_course_id_fkey"
    }).onDelete("cascade"),
  check("assignments_max_marks_check", sql`max_marks > 0`),
  check("assignments_priority_check", sql`priority = ANY (ARRAY['High'::text, 'Medium'::text, 'Normal'::text])`),
]);

export const quizzes = lms.table("quizzes", {
  id: text().primaryKey().notNull(),
  course_id: text().notNull(),
  title: text().notNull(),
  duration_minutes: integer().notNull(),
  passing_pct: integer().notNull(),
  max_attempts: integer().default(1).notNull(),
  question_count: integer().default(0).notNull(),
  available_from: timestamp({ withTimezone: true, mode: "date" }),
  due_at: timestamp({ withTimezone: true, mode: "date" }).notNull(),
}, (table) => [
  index("quizzes_course_idx").using("btree", table.course_id),
  foreignKey({
      columns: [table.course_id],
      foreignColumns: [courses.id],
      name: "quizzes_course_id_fkey"
    }).onDelete("cascade"),
  check("quizzes_duration_minutes_check", sql`duration_minutes > 0`),
  check("quizzes_max_attempts_check", sql`max_attempts > 0`),
  check("quizzes_passing_pct_check", sql`(passing_pct >= 0) AND (passing_pct <= 100)`),
]);

export const campus_events = lms.table("campus_events", {
  id: text().primaryKey().notNull(),
  title: text().notNull(),
  category: text().notNull(),
  starts_at: timestamp({ withTimezone: true, mode: "date" }).notNull(),
  ends_at: timestamp({ withTimezone: true, mode: "date" }),
  time_label: text().default("").notNull(),
  location: text().default("").notNull(),
  speaker: text(),
  is_featured: boolean().default(false).notNull(),
  description: text().default("").notNull(),
}, (table) => [
  check("campus_events_category_check", sql`category = ANY (ARRAY['Hackathons'::text, 'Guest Lectures'::text, 'Workshops'::text, 'Academic'::text])`),
]);

export const announcements = lms.table("announcements", {
  id: text().primaryKey().notNull(),
  title: text().notNull(),
  author: text().notNull(),
  department: text().default("").notNull(),
  category: text().notNull(),
  content: text().notNull(),
  attachment_name: text(),
  attachment_size: text(),
  published_at: timestamp({ withTimezone: true, mode: "date" }).notNull(),
}, (table) => [
  check("announcements_category_check", sql`category = ANY (ARRAY['Urgent'::text, 'Academic'::text, 'Infrastructure'::text, 'General'::text])`),
]);

export const faqs = lms.table("faqs", {
  id: text().primaryKey().notNull(),
  category: text().notNull(),
  question: text().notNull(),
  answer: text().notNull(),
  link_target: text(),
  link_label: text(),
  position: integer().default(0).notNull(),
}, (table) => [
]);

export const study_squads = lms.table("study_squads", {
  id: text().primaryKey().notNull(),
  name: text().notNull(),
  base_members: integer().default(0).notNull(),
  member_count: integer().default(0).notNull(),
  next_session: text().default("").notNull(),
  position: integer().default(0).notNull(),
}, (table) => [
  check("study_squads_base_members_check", sql`base_members >= 0`),
  check("study_squads_member_count_check", sql`member_count >= 0`),
]);

export const assignment_submissions = lms.table("assignment_submissions", {
  id: uuid().defaultRandom().primaryKey().notNull(),
  student_id: uuid().notNull(),
  assignment_id: text().notNull(),
  attempt_number: integer().notNull().default(1),
  status: text().default('Submitted').notNull(),
  repo_url: text(),
  comments: text(),
  file_path: text(),
  file_name: text(),
  file_size: text(),
  submitted_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
  score: integer(),
  grade: text(),
  feedback: text(),
  graded_at: timestamp({ withTimezone: true, mode: "date" }),
}, (table) => [
  foreignKey({
      columns: [table.assignment_id],
      foreignColumns: [assignments.id],
      name: "assignment_submissions_assignment_id_fkey"
    }).onDelete("cascade"),
  foreignKey({
      columns: [table.student_id],
      foreignColumns: [profiles.id],
      name: "assignment_submissions_student_id_fkey"
    }).onDelete("cascade"),
  unique("assignment_submissions_student_assignment_attempt_key").on(table.student_id, table.assignment_id, table.attempt_number),
  check("assignment_submission_attempt_positive", sql`${table.attempt_number} > 0`),
  check("assignment_submissions_comments_check", sql`char_length(comments) <= 4000`),
  check("assignment_submissions_score_check", sql`score >= 0`),
  // Submitted -> Under Review (an evaluator started) -> Graded (the evaluation was released).
  check("assignment_submissions_status_check", sql`status = ANY (ARRAY['Submitted'::text, 'Under Review'::text, 'Graded'::text])`),
]);

export const quiz_attempts = lms.table("quiz_attempts", {
  id: text().default(sql`('att-' || replace(gen_random_uuid()::text, '-', ''))`).primaryKey().notNull(),
  student_id: uuid().notNull(),
  quiz_id: text().notNull(),
  attempt_number: integer().notNull(),
  started_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
  deadline_at: timestamp({ withTimezone: true, mode: "date" }).notNull(),
  submitted_at: timestamp({ withTimezone: true, mode: "date" }),
  time_taken_seconds: integer(),
  answers: jsonb().default({}).notNull(),
  score: integer(),
  max_score: integer(),
  pct: integer(),
  passed: boolean(),
  feedback: text(),
}, (table) => [
  uniqueIndex("quiz_attempts_one_open_idx").using("btree", table.student_id, table.quiz_id).where(sql`(submitted_at IS NULL)`),
  index("quiz_attempts_open_deadline_idx").using("btree", table.deadline_at).where(sql`(submitted_at IS NULL)`),
  foreignKey({
      columns: [table.quiz_id],
      foreignColumns: [quizzes.id],
      name: "quiz_attempts_quiz_id_fkey"
    }).onDelete("cascade"),
  foreignKey({
      columns: [table.student_id],
      foreignColumns: [profiles.id],
      name: "quiz_attempts_student_id_fkey"
    }).onDelete("cascade"),
  unique("quiz_attempts_student_id_quiz_id_attempt_number_key").on(table.student_id, table.quiz_id, table.attempt_number),
  check("quiz_attempts_answers_check", sql`jsonb_typeof(answers) = 'object'::text`),
  check("quiz_attempts_attempt_number_check", sql`attempt_number > 0`),
  check("quiz_attempts_check", sql`((submitted_at IS NULL) AND (score IS NULL) AND (pct IS NULL) AND (passed IS NULL)) OR ((submitted_at IS NOT NULL) AND (score IS NOT NULL) AND (max_score IS NOT NULL) AND (pct IS NOT NULL) AND (passed IS NOT NULL) AND (time_taken_seconds IS NOT NULL))`),
  check("quiz_attempts_max_score_check", sql`max_score > 0`),
  check("quiz_attempts_pct_check", sql`(pct >= 0) AND (pct <= 100)`),
  check("quiz_attempts_score_check", sql`score >= 0`),
  check("quiz_attempts_time_taken_seconds_check", sql`time_taken_seconds > 0`),
]);

export const grades = lms.table("grades", {
  id: uuid().defaultRandom().primaryKey().notNull(),
  student_id: uuid().notNull(),
  course_code: text().notNull(),
  course_title: text().notNull(),
  credits: integer().notNull(),
  midterm: numeric({ precision: 5, scale: 1, mode: "number" }).notNull(),
  assignments: numeric({ precision: 5, scale: 1, mode: "number" }).notNull(),
  final_exam: numeric({ precision: 5, scale: 1, mode: "number" }).notNull(),
  total_score: numeric({ precision: 5, scale: 1, mode: "number" }).notNull(),
  letter_grade: text().notNull(),
  status: text().notNull(),
  term: text().notNull(),
  position: integer().default(0).notNull(),
}, (table) => [
  index("grades_student_idx").using("btree", table.student_id),
  foreignKey({
      columns: [table.student_id],
      foreignColumns: [profiles.id],
      name: "grades_student_id_fkey"
    }).onDelete("cascade"),
  check("grades_letter_grade_check", sql`letter_grade = ANY (ARRAY['A+'::text, 'A'::text, 'A-'::text, 'B+'::text, 'B'::text])`),
  check("grades_status_check", sql`status = ANY (ARRAY['Passed with Honors'::text, 'Passed'::text, 'In Progress'::text])`),
]);

export const attendance_records = lms.table("attendance_records", {
  // You can use { mode: "bigint" } if numbers are exceeding js number limitations
  id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  student_id: uuid().notNull(),
  course_code: text().notNull(),
  course_name: text().notNull(),
  class_date: date().notNull(),
  status: text().notNull(),
}, (table) => [
  foreignKey({
      columns: [table.student_id],
      foreignColumns: [profiles.id],
      name: "attendance_records_student_id_fkey"
    }).onDelete("cascade"),
  unique("attendance_records_student_id_course_code_class_date_key").on(table.student_id, table.course_code, table.class_date),
  check("attendance_records_status_check", sql`status = ANY (ARRAY['Present'::text, 'Late'::text, 'Absent'::text, 'Excused'::text])`),
]);

export const leave_requests = lms.table("leave_requests", {
  id: uuid().defaultRandom().primaryKey().notNull(),
  student_id: uuid().notNull(),
  course_code: text().notNull(),
  leave_date: date().notNull(),
  reason: text().notNull(),
  status: text().default('Pending').notNull(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
      columns: [table.student_id],
      foreignColumns: [profiles.id],
      name: "leave_requests_student_id_fkey"
    }).onDelete("cascade"),
  check("leave_requests_course_code_check", sql`(char_length(course_code) >= 2) AND (char_length(course_code) <= 20)`),
  check("leave_requests_reason_check", sql`(char_length(TRIM(BOTH FROM reason)) >= 10) AND (char_length(TRIM(BOTH FROM reason)) <= 1000)`),
  check("leave_requests_status_check", sql`status = ANY (ARRAY['Pending'::text, 'Approved'::text, 'Declined'::text])`),
]);

export const notes = lms.table("notes", {
  id: uuid().defaultRandom().primaryKey().notNull(),
  student_id: uuid().notNull(),
  title: text().notNull(),
  course: text().default("").notNull(),
  content: text().default("").notNull(),
  snippet: text(),
  tags: text().array().default(sql`'{}'::text[]`).notNull(),
  pinned: boolean().default(false).notNull(),
  lesson: text(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
  updated_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  index("notes_student_idx").using("btree", table.student_id, table.updated_at.desc()),
  foreignKey({
      columns: [table.student_id],
      foreignColumns: [profiles.id],
      name: "notes_student_id_fkey"
    }).onDelete("cascade"),
  check("notes_content_check", sql`char_length(content) <= 20000`),
  check("notes_course_check", sql`char_length(course) <= 200`),
  check("notes_lesson_check", sql`char_length(lesson) <= 200`),
  check("notes_snippet_check", sql`char_length(snippet) <= 20000`),
  check("notes_tags_check", sql`cardinality(tags) <= 20`),
  check("notes_title_check", sql`(char_length(TRIM(BOTH FROM title)) >= 1) AND (char_length(TRIM(BOTH FROM title)) <= 200)`),
]);

export const support_tickets = lms.table("support_tickets", {
  id: text().primaryKey().notNull(),
  /** Whoever raised the ticket: a student or a teacher. */
  student_id: uuid().notNull(),
  category: text().notNull(),
  subject: text().notNull(),
  description: text().notNull(),
  priority: text().notNull(),
  status: text().default('Open').notNull(),
  attachment_name: text(),
  attachment_size: text(),
  attachment_path: text(),
  resolution_notes: text(),
  last_update_by: text(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
  updated_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  index("support_tickets_student_idx").using("btree", table.student_id, table.created_at.desc()),
  foreignKey({
      columns: [table.student_id],
      foreignColumns: [users.id],
      name: "support_tickets_student_id_fkey"
    }).onDelete("cascade"),
  check("support_tickets_category_check", sql`(char_length(category) >= 2) AND (char_length(category) <= 80)`),
  check("support_tickets_description_check", sql`(char_length(TRIM(BOTH FROM description)) >= 20) AND (char_length(TRIM(BOTH FROM description)) <= 5000)`),
  check("support_tickets_priority_check", sql`priority = ANY (ARRAY['Low'::text, 'Medium'::text, 'High'::text, 'Urgent'::text])`),
  check("support_tickets_status_check", sql`status = ANY (ARRAY['Open'::text, 'In Progress'::text, 'Resolved'::text, 'Closed'::text])`),
  check("support_tickets_subject_check", sql`(char_length(TRIM(BOTH FROM subject)) >= 8) AND (char_length(TRIM(BOTH FROM subject)) <= 200)`),
]);

export const ticket_replies = lms.table("ticket_replies", {
  id: uuid().defaultRandom().primaryKey().notNull(),
  ticket_id: text().notNull(),
  author_id: uuid(),
  author_name: text().notNull(),
  author_role: text().notNull(),
  author_avatar: text(),
  content: text().notNull(),
  attachment_name: text(),
  attachment_path: text(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  index("ticket_replies_ticket_idx").using("btree", table.ticket_id, table.created_at),
  foreignKey({
      columns: [table.author_id],
      foreignColumns: [users.id],
      name: "ticket_replies_author_id_fkey"
    }).onDelete("set null"),
  foreignKey({
      columns: [table.ticket_id],
      foreignColumns: [support_tickets.id],
      name: "ticket_replies_ticket_id_fkey"
    }).onDelete("cascade"),
  check("ticket_replies_author_role_check", sql`author_role = ANY (ARRAY['Student'::text, 'Support Team'::text, 'Faculty'::text, 'System'::text])`),
  check("ticket_replies_content_check", sql`(char_length(TRIM(BOTH FROM content)) >= 1) AND (char_length(TRIM(BOTH FROM content)) <= 5000)`),
]);

export const support_chat_messages = lms.table("support_chat_messages", {
  // You can use { mode: "bigint" } if numbers are exceeding js number limitations
  id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  student_id: uuid().notNull(),
  sender: text().notNull(),
  body: text().notNull(),
  /** The support agent who wrote an agent message; null for the automatic acknowledgement. */
  agent_id: uuid().references(() => users.id, { onDelete: "set null" }),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  index("support_chat_student_idx").using("btree", table.student_id, table.created_at),
  foreignKey({
      columns: [table.student_id],
      foreignColumns: [profiles.id],
      name: "support_chat_messages_student_id_fkey"
    }).onDelete("cascade"),
  check("support_chat_messages_body_check", sql`(char_length(TRIM(BOTH FROM body)) >= 1) AND (char_length(TRIM(BOTH FROM body)) <= 2000)`),
  check("support_chat_messages_sender_check", sql`sender = ANY (ARRAY['student'::text, 'agent'::text])`),
]);

export const interview_sessions = lms.table("interview_sessions", {
  id: uuid().defaultRandom().primaryKey().notNull(),
  student_id: uuid().notNull(),
  role: text().notNull(),
  type: text().notNull(),
  level: text().notNull(),
  score: integer().notNull(),
  duration_seconds: integer().notNull(),
  responses: jsonb().default([]).notNull(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  index("interview_sessions_student_idx").using("btree", table.student_id, table.created_at.desc()),
  foreignKey({
      columns: [table.student_id],
      foreignColumns: [profiles.id],
      name: "interview_sessions_student_id_fkey"
    }).onDelete("cascade"),
  check("interview_sessions_duration_seconds_check", sql`duration_seconds >= 0`),
  check("interview_sessions_level_check", sql`(char_length(level) >= 2) AND (char_length(level) <= 40)`),
  check("interview_sessions_responses_check", sql`(jsonb_typeof(responses) = 'array'::text) AND (pg_column_size(responses) < 65536)`),
  check("interview_sessions_role_check", sql`(char_length(role) >= 2) AND (char_length(role) <= 80)`),
  check("interview_sessions_score_check", sql`(score >= 0) AND (score <= 100)`),
  check("interview_sessions_type_check", sql`type = ANY (ARRAY['Technical'::text, 'HR'::text, 'Behavioral'::text, 'Coding'::text, 'Aptitude'::text])`),
]);

export const resumes = lms.table("resumes", {
  student_id: uuid().primaryKey().notNull(),
  data: jsonb().notNull(),
  updated_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
      columns: [table.student_id],
      foreignColumns: [profiles.id],
      name: "resumes_student_id_fkey"
    }).onDelete("cascade"),
  check("resumes_data_check", sql`(jsonb_typeof(data) = 'object'::text) AND (pg_column_size(data) < 65536)`),
]);

export const notifications = lms.table("notifications", {
  id: uuid().defaultRandom().primaryKey().notNull(),
  student_id: uuid().notNull(),
  kind: text().notNull(),
  title: text().notNull(),
  message: text().default("").notNull(),
  link: text(),
  read_at: timestamp({ withTimezone: true, mode: "date" }),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  index("notifications_student_idx").using("btree", table.student_id, table.created_at.desc()),
  foreignKey({
      columns: [table.student_id],
      foreignColumns: [users.id],
      name: "notifications_student_id_fkey"
    }).onDelete("cascade"),
  check("notifications_kind_check", sql`kind = ANY (ARRAY['class'::text, 'doubt'::text, 'grade'::text, 'system'::text, 'payment'::text, 'assessment'::text])`),
]);

export const community_posts = lms.table("community_posts", {
  id: text().default(sql`gen_random_uuid()::text`).primaryKey().notNull(),
  author_id: uuid(),
  author_name: text().default("").notNull(),
  author_avatar: text(),
  author_badge: text().default('Student').notNull(),
  channel: text().notNull(),
  title: text().notNull(),
  content: text().default("").notNull(),
  base_likes: integer().default(0).notNull(),
  base_replies: integer().default(0).notNull(),
  like_count: integer().default(0).notNull(),
  reply_count: integer().default(0).notNull(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  index("community_posts_created_idx").using("btree", table.created_at.desc()),
  foreignKey({
      columns: [table.author_id],
      foreignColumns: [profiles.id],
      name: "community_posts_author_id_fkey"
    }).onDelete("cascade"),
  check("community_posts_base_likes_check", sql`base_likes >= 0`),
  check("community_posts_base_replies_check", sql`base_replies >= 0`),
  check("community_posts_channel_check", sql`channel = ANY (ARRAY['Hackathons'::text, 'Research & Labs'::text, 'Study Groups'::text, 'General'::text, 'Career'::text])`),
  check("community_posts_content_check", sql`char_length(content) <= 5000`),
  check("community_posts_like_count_check", sql`like_count >= 0`),
  check("community_posts_reply_count_check", sql`reply_count >= 0`),
  check("community_posts_title_check", sql`(char_length(TRIM(BOTH FROM title)) >= 6) AND (char_length(TRIM(BOTH FROM title)) <= 160)`),
]);

export const post_replies = lms.table("post_replies", {
  id: text().default(sql`gen_random_uuid()::text`).primaryKey().notNull(),
  post_id: text().notNull(),
  author_id: uuid(),
  author_name: text().default("").notNull(),
  author_avatar: text(),
  body: text().notNull(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  index("post_replies_post_idx").using("btree", table.post_id, table.created_at),
  foreignKey({
      columns: [table.author_id],
      foreignColumns: [profiles.id],
      name: "post_replies_author_id_fkey"
    }).onDelete("cascade"),
  foreignKey({
      columns: [table.post_id],
      foreignColumns: [community_posts.id],
      name: "post_replies_post_id_fkey"
    }).onDelete("cascade"),
  check("post_replies_body_check", sql`(char_length(TRIM(BOTH FROM body)) >= 1) AND (char_length(TRIM(BOTH FROM body)) <= 2000)`),
]);

export const course_questions = lms.table("course_questions", {
  id: text().default(sql`gen_random_uuid()::text`).primaryKey().notNull(),
  course_id: text().notNull(),
  author_id: uuid(),
  author_name: text().default("").notNull(),
  author_avatar: text(),
  body: text().notNull(),
  base_votes: integer().default(0).notNull(),
  vote_count: integer().default(0).notNull(),
  answer_author: text(),
  answer_text: text(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  index("course_questions_course_idx").using("btree", table.course_id, table.created_at.desc()),
  foreignKey({
      columns: [table.author_id],
      foreignColumns: [profiles.id],
      name: "course_questions_author_id_fkey"
    }).onDelete("cascade"),
  foreignKey({
      columns: [table.course_id],
      foreignColumns: [courses.id],
      name: "course_questions_course_id_fkey"
    }).onDelete("cascade"),
  check("course_questions_base_votes_check", sql`base_votes >= 0`),
  check("course_questions_body_check", sql`(char_length(TRIM(BOTH FROM body)) >= 1) AND (char_length(TRIM(BOTH FROM body)) <= 2000)`),
  check("course_questions_vote_count_check", sql`vote_count >= 0`),
]);

export const enrollments = lms.table("enrollments", {
  student_id: uuid().notNull(),
  course_id: text().notNull(),
  enrolled_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
      columns: [table.course_id],
      foreignColumns: [courses.id],
      name: "enrollments_course_id_fkey"
    }).onDelete("cascade"),
  foreignKey({
      columns: [table.student_id],
      foreignColumns: [profiles.id],
      name: "enrollments_student_id_fkey"
    }).onDelete("cascade"),
  primaryKey({ columns: [table.student_id, table.course_id], name: "enrollments_pkey"}),
]);

export const event_registrations = lms.table("event_registrations", {
  student_id: uuid().notNull(),
  event_id: text().notNull(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
      columns: [table.event_id],
      foreignColumns: [campus_events.id],
      name: "event_registrations_event_id_fkey"
    }).onDelete("cascade"),
  foreignKey({
      columns: [table.student_id],
      foreignColumns: [profiles.id],
      name: "event_registrations_student_id_fkey"
    }).onDelete("cascade"),
  primaryKey({ columns: [table.student_id, table.event_id], name: "event_registrations_pkey"}),
]);

export const announcement_reads = lms.table("announcement_reads", {
  student_id: uuid().notNull(),
  announcement_id: text().notNull(),
  read_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
      columns: [table.announcement_id],
      foreignColumns: [announcements.id],
      name: "announcement_reads_announcement_id_fkey"
    }).onDelete("cascade"),
  foreignKey({
      columns: [table.student_id],
      foreignColumns: [profiles.id],
      name: "announcement_reads_student_id_fkey"
    }).onDelete("cascade"),
  primaryKey({ columns: [table.student_id, table.announcement_id], name: "announcement_reads_pkey"}),
]);

export const post_likes = lms.table("post_likes", {
  post_id: text().notNull(),
  student_id: uuid().notNull(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
      columns: [table.post_id],
      foreignColumns: [community_posts.id],
      name: "post_likes_post_id_fkey"
    }).onDelete("cascade"),
  foreignKey({
      columns: [table.student_id],
      foreignColumns: [profiles.id],
      name: "post_likes_student_id_fkey"
    }).onDelete("cascade"),
  primaryKey({ columns: [table.post_id, table.student_id], name: "post_likes_pkey"}),
]);

export const post_saves = lms.table("post_saves", {
  post_id: text().notNull(),
  student_id: uuid().notNull(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
      columns: [table.post_id],
      foreignColumns: [community_posts.id],
      name: "post_saves_post_id_fkey"
    }).onDelete("cascade"),
  foreignKey({
      columns: [table.student_id],
      foreignColumns: [profiles.id],
      name: "post_saves_student_id_fkey"
    }).onDelete("cascade"),
  primaryKey({ columns: [table.post_id, table.student_id], name: "post_saves_pkey"}),
]);

export const squad_members = lms.table("squad_members", {
  squad_id: text().notNull(),
  student_id: uuid().notNull(),
  joined_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
      columns: [table.squad_id],
      foreignColumns: [study_squads.id],
      name: "squad_members_squad_id_fkey"
    }).onDelete("cascade"),
  foreignKey({
      columns: [table.student_id],
      foreignColumns: [profiles.id],
      name: "squad_members_student_id_fkey"
    }).onDelete("cascade"),
  primaryKey({ columns: [table.squad_id, table.student_id], name: "squad_members_pkey"}),
]);

export const course_question_votes = lms.table("course_question_votes", {
  question_id: text().notNull(),
  student_id: uuid().notNull(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
      columns: [table.question_id],
      foreignColumns: [course_questions.id],
      name: "course_question_votes_question_id_fkey"
    }).onDelete("cascade"),
  foreignKey({
      columns: [table.student_id],
      foreignColumns: [profiles.id],
      name: "course_question_votes_student_id_fkey"
    }).onDelete("cascade"),
  primaryKey({ columns: [table.question_id, table.student_id], name: "course_question_votes_pkey"}),
]);

export const lesson_progress = lms.table("lesson_progress", {
  student_id: uuid().notNull(),
  lesson_id: text().notNull(),
  course_id: text().notNull(),
  completed_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  index("lesson_progress_course_idx").using("btree", table.student_id, table.course_id),
  foreignKey({
      columns: [table.course_id],
      foreignColumns: [courses.id],
      name: "lesson_progress_course_id_fkey"
    }).onDelete("cascade"),
  foreignKey({
      columns: [table.lesson_id],
      foreignColumns: [lessons.id],
      name: "lesson_progress_lesson_id_fkey"
    }).onDelete("cascade"),
  foreignKey({
      columns: [table.student_id],
      foreignColumns: [profiles.id],
      name: "lesson_progress_student_id_fkey"
    }).onDelete("cascade"),
  primaryKey({ columns: [table.student_id, table.lesson_id], name: "lesson_progress_pkey"}),
]);

/** One live-chat conversation per learner: an agent can resolve it; the learner's next message reopens it. */
export const support_chats = lms.table("support_chats", {
  student_id: uuid().primaryKey().references(() => profiles.id, { onDelete: "cascade" }),
  resolved_at: timestamp({ withTimezone: true }),
  updated_at: timestamp({ withTimezone: true }).defaultNow().notNull(),
});

/** When a learner first opened a lesson. A lesson can only be marked complete after it was opened. */
export const lesson_opens = lms.table("lesson_opens", {
  student_id: uuid().notNull().references(() => profiles.id, { onDelete: "cascade" }),
  lesson_id: text().notNull().references(() => lessons.id, { onDelete: "cascade" }),
  opened_at: timestamp({ withTimezone: true }).defaultNow().notNull(),
}, (table) => [primaryKey({ columns: [table.student_id, table.lesson_id] })]);

export const study_activity = lms.table("study_activity", {
  student_id: uuid().notNull(),
  day: date().notNull(),
  minutes: integer().default(0).notNull(),
  lessons: integer().default(0).notNull(),
}, (table) => [
  foreignKey({
      columns: [table.student_id],
      foreignColumns: [profiles.id],
      name: "study_activity_student_id_fkey"
    }).onDelete("cascade"),
  primaryKey({ columns: [table.student_id, table.day], name: "study_activity_pkey"}),
  check("study_activity_lessons_check", sql`lessons >= 0`),
  check("study_activity_minutes_check", sql`minutes >= 0`),
]);

export const gpa_history = lms.table("gpa_history", {
  student_id: uuid().notNull(),
  position: integer().notNull(),
  term: text().notNull(),
  gpa: numeric({ precision: 3, scale: 2, mode: "number" }).notNull(),
}, (table) => [
  foreignKey({
      columns: [table.student_id],
      foreignColumns: [profiles.id],
      name: "gpa_history_student_id_fkey"
    }).onDelete("cascade"),
  primaryKey({ columns: [table.student_id, table.position], name: "gpa_history_pkey"}),
  check("gpa_history_gpa_check", sql`(gpa >= (0)::numeric) AND (gpa <= (4)::numeric)`),
]);

export const reminders = lms.table("reminders", {
  student_id: uuid().notNull(),
  target_type: text().notNull(),
  target_id: text().notNull(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
      columns: [table.student_id],
      foreignColumns: [profiles.id],
      name: "reminders_student_id_fkey"
    }).onDelete("cascade"),
  primaryKey({ columns: [table.student_id, table.target_type, table.target_id], name: "reminders_pkey"}),
  check("reminders_target_id_check", sql`char_length(target_id) <= 64`),
  check("reminders_target_type_check", sql`target_type = ANY (ARRAY['slot'::text, 'quiz'::text, 'event'::text])`),
]);

export const faq_votes = lms.table("faq_votes", {
  student_id: uuid().notNull(),
  faq_id: text().notNull(),
  vote: text().notNull(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
      columns: [table.faq_id],
      foreignColumns: [faqs.id],
      name: "faq_votes_faq_id_fkey"
    }).onDelete("cascade"),
  foreignKey({
      columns: [table.student_id],
      foreignColumns: [profiles.id],
      name: "faq_votes_student_id_fkey"
    }).onDelete("cascade"),
  primaryKey({ columns: [table.student_id, table.faq_id], name: "faq_votes_pkey"}),
  check("faq_votes_vote_check", sql`vote = ANY (ARRAY['up'::text, 'down'::text])`),
]);

export const quiz_questions = lms.table("quiz_questions", {
  quiz_id: text().notNull(),
  position: integer().notNull(),
  question: text().notNull(),
  options: text().array().notNull(),
  correct_index: integer().notNull(),
  explanation: text().default("").notNull(),
  topic: text(),
  difficulty: text(),
}, (table) => [
  foreignKey({
      columns: [table.quiz_id],
      foreignColumns: [quizzes.id],
      name: "quiz_questions_quiz_id_fkey"
    }).onDelete("cascade"),
  primaryKey({ columns: [table.quiz_id, table.position], name: "quiz_questions_pkey"}),
  check("quiz_questions_check", sql`(correct_index >= 0) AND (correct_index < cardinality(options))`),
  check("quiz_questions_difficulty_check", sql`difficulty = ANY (ARRAY['Easy'::text, 'Medium'::text, 'Hard'::text])`),
  check("quiz_questions_options_check", sql`(cardinality(options) >= 2) AND (cardinality(options) <= 6)`),
  check("quiz_questions_position_check", sql`"position" > 0`),
]);

/* ------------------------------------------------------------------------------------------------------------------
 * Evaluation: evaluators score assignment submissions against a rubric, release the results to students, and answer
 * students' re-evaluation requests.
 * ---------------------------------------------------------------------------------------------------------------- */

/** Evaluator details, one row per evaluator (name, email and photo are on users). */
export const evaluator_profiles = lms.table("evaluator_profiles", {
  id: uuid().primaryKey().notNull(),
  title: text().default('Evaluator').notNull(),
  department: text().default("").notNull(),
  specializations: text().array().default(sql`'{}'::text[]`).notNull(),
  /** Portal settings: queue sort, auto-advance, rubric level details, daily goal. */
  preferences: jsonb().default({}).notNull(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
  updated_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
      columns: [table.id],
      foreignColumns: [users.id],
      name: "evaluator_profiles_id_fkey"
    }).onDelete("cascade"),
  check("evaluator_profiles_title_check", sql`(char_length(title) >= 1) AND (char_length(title) <= 120)`),
  check("evaluator_profiles_department_check", sql`char_length(department) <= 160`),
  check("evaluator_profiles_specializations_check", sql`cardinality(specializations) <= 12`),
  check("evaluator_profiles_preferences_check", sql`(jsonb_typeof(preferences) = 'object'::text) AND (pg_column_size(preferences) < 4096)`),
]);

/** The official marking rubric of an assignment. Its criteria add up to the assignment's max_marks. */
export const rubrics = lms.table("rubrics", {
  id: text().primaryKey().notNull(),
  assignment_id: text().notNull(),
  title: text().notNull(),
  version: text().default('v1').notNull(),
  /** How to mark: what to run or read first, common deductions. */
  guidance: text().default("").notNull(),
}, (table) => [
  foreignKey({
      columns: [table.assignment_id],
      foreignColumns: [assignments.id],
      name: "rubrics_assignment_id_fkey"
    }).onDelete("cascade"),
  unique("rubrics_assignment_id_key").on(table.assignment_id),
]);

export const rubric_criteria = lms.table("rubric_criteria", {
  id: text().primaryKey().notNull(),
  rubric_id: text().notNull(),
  position: integer().notNull(),
  title: text().notNull(),
  description: text().default("").notNull(),
  max_points: integer().notNull(),
  /** Performance levels, best first: [{ "label": "Exemplary", "points": 30, "description": "…" }]. */
  levels: jsonb().default([]).notNull(),
}, (table) => [
  foreignKey({
      columns: [table.rubric_id],
      foreignColumns: [rubrics.id],
      name: "rubric_criteria_rubric_id_fkey"
    }).onDelete("cascade"),
  unique("rubric_criteria_rubric_id_position_key").on(table.rubric_id, table.position),
  check("rubric_criteria_max_points_check", sql`(max_points > 0) AND (max_points <= 1000)`),
  check("rubric_criteria_levels_check", sql`jsonb_typeof(levels) = 'array'::text`),
]);

/** Which assignments an evaluator marks. */
export const evaluator_assignments = lms.table("evaluator_assignments", {
  evaluator_id: uuid().notNull(),
  assignment_id: text().notNull(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  index("evaluator_assignments_assignment_idx").using("btree", table.assignment_id),
  foreignKey({
      columns: [table.evaluator_id],
      foreignColumns: [users.id],
      name: "evaluator_assignments_evaluator_id_fkey"
    }).onDelete("cascade"),
  foreignKey({
      columns: [table.assignment_id],
      foreignColumns: [assignments.id],
      name: "evaluator_assignments_assignment_id_fkey"
    }).onDelete("cascade"),
  primaryKey({ columns: [table.evaluator_id, table.assignment_id], name: "evaluator_assignments_pkey"}),
]);

/**
 * The marking of one submission. draft: being scored, owned by the evaluator who started it; evaluated: scored and
 * waiting for release; released: the student sees the score. scores = { "<criterion id>": { "points": 24, "comment": "…" } }.
 */
export const evaluations = lms.table("evaluations", {
  id: uuid().defaultRandom().primaryKey().notNull(),
  submission_id: uuid().notNull(),
  evaluator_id: uuid(),
  status: text().default('draft').notNull(),
  scores: jsonb().default({}).notNull(),
  /** Sum of the criterion points (rubric scale). */
  total: integer().default(0).notNull(),
  /** Shared with the student on release. */
  feedback: text().default("").notNull(),
  /** Only the evaluator who wrote it sees it. */
  private_note: text().default("").notNull(),
  started_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
  updated_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
  evaluated_at: timestamp({ withTimezone: true, mode: "date" }),
  released_at: timestamp({ withTimezone: true, mode: "date" }),
}, (table) => [
  index("evaluations_evaluator_idx").using("btree", table.evaluator_id, table.status),
  foreignKey({
      columns: [table.submission_id],
      foreignColumns: [assignment_submissions.id],
      name: "evaluations_submission_id_fkey"
    }).onDelete("cascade"),
  foreignKey({
      columns: [table.evaluator_id],
      foreignColumns: [users.id],
      name: "evaluations_evaluator_id_fkey"
    }).onDelete("set null"),
  unique("evaluations_submission_id_key").on(table.submission_id),
  check("evaluations_status_check", sql`status = ANY (ARRAY['draft'::text, 'evaluated'::text, 'released'::text])`),
  check("evaluations_scores_check", sql`(jsonb_typeof(scores) = 'object'::text) AND (pg_column_size(scores) < 32768)`),
  check("evaluations_total_check", sql`total >= 0`),
  check("evaluations_feedback_check", sql`char_length(feedback) <= 4000`),
  check("evaluations_private_note_check", sql`char_length(private_note) <= 2000`),
  check("evaluations_check", sql`((status = 'draft'::text) OR (evaluated_at IS NOT NULL)) AND ((status <> 'released'::text) OR (released_at IS NOT NULL))`),
]);

/** A student's request to have a released grade looked at again. One per submission. */
export const reevaluation_requests = lms.table("reevaluation_requests", {
  id: uuid().defaultRandom().primaryKey().notNull(),
  submission_id: uuid().notNull(),
  student_id: uuid().notNull(),
  reason: text().notNull(),
  status: text().default('Pending').notNull(),
  original_score: integer().notNull(),
  revised_score: integer(),
  /** The evaluator's answer to the student. */
  resolution: text(),
  handled_by: uuid(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
  updated_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
  resolved_at: timestamp({ withTimezone: true, mode: "date" }),
}, (table) => [
  index("reevaluation_requests_status_idx").using("btree", table.status, table.created_at),
  index("reevaluation_requests_student_idx").using("btree", table.student_id),
  foreignKey({
      columns: [table.submission_id],
      foreignColumns: [assignment_submissions.id],
      name: "reevaluation_requests_submission_id_fkey"
    }).onDelete("cascade"),
  foreignKey({
      columns: [table.student_id],
      foreignColumns: [profiles.id],
      name: "reevaluation_requests_student_id_fkey"
    }).onDelete("cascade"),
  foreignKey({
      columns: [table.handled_by],
      foreignColumns: [users.id],
      name: "reevaluation_requests_handled_by_fkey"
    }).onDelete("set null"),
  unique("reevaluation_requests_submission_id_key").on(table.submission_id),
  check("reevaluation_requests_status_check", sql`status = ANY (ARRAY['Pending'::text, 'In Review'::text, 'Revised'::text, 'Upheld'::text])`),
  check("reevaluation_requests_reason_check", sql`(char_length(reason) >= 20) AND (char_length(reason) <= 1000)`),
  check("reevaluation_requests_resolution_check", sql`char_length(resolution) <= 2000`),
  check("reevaluation_requests_scores_check", sql`(original_score >= 0) AND ((revised_score IS NULL) OR (revised_score >= 0))`),
  check("reevaluation_requests_check", sql`((status = ANY (ARRAY['Pending'::text, 'In Review'::text])) AND (resolved_at IS NULL) AND (revised_score IS NULL)) OR ((status = 'Upheld'::text) AND (resolved_at IS NOT NULL) AND (resolution IS NOT NULL) AND (revised_score IS NULL)) OR ((status = 'Revised'::text) AND (resolved_at IS NOT NULL) AND (resolution IS NOT NULL) AND (revised_score IS NOT NULL))`),
]);

/** Alumni Directory entries posted/edited/deleted by Admin and shown in Student Alumni Network. */
export const alumni_profiles = lms.table("alumni_profiles", {
  id: text().primaryKey().notNull(),
  name: text().notNull(),
  avatar: text().default("").notNull(),
  tag: text().notNull(),
  current_company: text().notNull(),
  company_logo: text().default("").notNull(),
  role: text().notNull(),
  hike: text().default("").notNull(),
  lms_program: text().default("Joined Quantum School").notNull(),
  prior_role: text().default("").notNull(),
  prior_company: text().default("").notNull(),
  location: text().notNull(),
  degree: text().notNull(),
  package: text().default("").notNull(),
  bio: text().default("").notNull(),
  prep_strategy: text().default("").notNull(),
  skills: text().array().default(sql`'{}'::text[]`).notNull(),
  linkedin_url: text().default("").notNull(),
  position: integer().default(0).notNull(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
  updated_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  index("alumni_profiles_position_idx").using("btree", table.position),
  check("alumni_profiles_tag_check", sql`tag = ANY (ARRAY['Career Gap'::text, 'Fresher'::text, 'Non-Tech to Tech'::text, 'Switcher'::text, 'Upskiller'::text])`),
  check("alumni_profiles_name_check", sql`(char_length(name) >= 1) AND (char_length(name) <= 120)`),
]);

/** Spotlight placement story cards shown in Student Dashboard Placement Stories reel. */
export const placement_stories = lms.table("placement_stories", {
  id: text().primaryKey().notNull(),
  first_name: text().notNull(),
  full_name: text().notNull(),
  company: text().notNull(),
  role: text().notNull(),
  package: text().default("").notNull(),
  head: text().notNull(),
  quote: text().notNull(),
  highlight: text().default("Featured Offer").notNull(),
  accent: text().default("#2563EB").notNull(),
  glow: text().default("rgba(37, 99, 235, 0.38)").notNull(),
  kicker_class: text().default("text-sky-300").notNull(),
  avatar_bg: text().default("from-blue-500 to-indigo-600").notNull(),
  /** Portrait photo or video poster for the reel card (a URL). */
  image: text().default("").notNull(),
  /** The story video: a YouTube link or a direct video file URL. */
  video: text().default("").notNull(),
  position: integer().default(0).notNull(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
  updated_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  index("placement_stories_position_idx").using("btree", table.position),
  check("placement_stories_name_check", sql`(char_length(full_name) >= 1) AND (char_length(full_name) <= 120)`),
]);

/** Recent placement cards shown in Student Dashboard MirrorFlip carousel. */
export const recent_placements = lms.table("recent_placements", {
  id: text().primaryKey().notNull(),
  name: text().notNull(),
  company: text().notNull(),
  role: text().default("").notNull(),
  color: text().default("#2563EB").notNull(),
  src: text().default("").notNull(),
  offset_y: integer().default(0).notNull(),
  position: integer().default(0).notNull(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
  updated_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  index("recent_placements_position_idx").using("btree", table.position),
  check("recent_placements_name_check", sql`(char_length(name) >= 1) AND (char_length(name) <= 120)`),
]);

export const course_offers = lms.table("course_offers", {
  /** Self-paced offers always belong to a course. A live offer is owned by exactly one batch and has no course. */
  id: text().primaryKey(), course_id: text().references(() => courses.id, { onDelete: "cascade" }),
  mode: text().notNull(), title: text().notNull(), price: integer().notNull().default(0), currency: text().notNull().default("INR"),
  status: text().notNull().default("Draft"),
  completion_policy: jsonb().notNull().default({ requiredLessonsPercent: 100, requiredAssessments: true, passMark: 40, batchEnded: true, attendancePercent: 0 }),
  created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, t => [unique("offers_id_course_key").on(t.id, t.course_id), check("offer_mode", sql`${t.mode} in ('live','self_paced')`), check("offer_self_paced_needs_course", sql`${t.mode} <> 'self_paced' or ${t.course_id} is not null`),
  check("offer_status", sql`${t.status} in ('Draft','Published','Archived')`), check("offer_price", sql`${t.price} >= 0`)]);

/** Cohort batches owned by admins and linked to courses. */
export const cohort_batches = lms.table("cohort_batches", {
  id: text().primaryKey().notNull(),
  name: text().notNull(),
  /** Optional topic label only. A batch never grants course lessons and a course never lists batches. */
  course_id: text(),
  offer_id: text().references(() => course_offers.id),
  lifecycle: text().notNull().default("Draft"),
  minimum_paid_registrations: integer(),
  registration_deadline: timestamp({ withTimezone: true }),
  starts_at: timestamp({ withTimezone: true }), ends_at: timestamp({ withTimezone: true }),
  underfilled_action: text().notNull().default("admin_decides"),
  allow_late_join: boolean().notNull().default(false),
  join_before_minutes: integer().notNull().default(15), join_after_minutes: integer().notNull().default(30),
  instructor: text().notNull(),
  instructor_avatar: text().default("").notNull(),
  schedule: text().default("Mon, Wed, Fri · 7:30 PM - 9:30 PM").notNull(),
  timezone: text().default("Asia/Kolkata").notNull(),
  max_seats: integer().default(100).notNull(),
  delivery_mode: text().default("Live + Replay").notNull(),
  replay_enabled: boolean().notNull().default(true),
  replay_delay_hours: integer().default(2).notNull(),
  access_expiry_months: integer().default(12).notNull(),
  notes: text().default("").notNull(),
  position: integer().default(0).notNull(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
  updated_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  check("batch_lifecycle", sql`${table.lifecycle} in ('Draft','Recruiting','Ready','Scheduled','Running','Completed','Cancelled')`),
  check("batch_threshold", sql`${table.minimum_paid_registrations} is null or ${table.minimum_paid_registrations} between 0 and ${table.max_seats}`),
  index("cohort_batches_course_idx").using("btree", table.course_id),
  index("cohort_batches_position_idx").using("btree", table.position, table.created_at),
  foreignKey({
    columns: [table.course_id],
    foreignColumns: [courses.id],
    name: "cohort_batches_course_id_fkey",
  }).onDelete("set null"),
  check("cohort_batches_name_check", sql`(char_length(name) >= 2) AND (char_length(name) <= 150)`),
  check("cohort_batches_max_seats_check", sql`max_seats > 0`),
  check("cohort_batches_delivery_mode_check", sql`delivery_mode = ANY (ARRAY['Live + Replay'::text, 'Replay Only'::text, 'Self-Paced'::text])`),
  check("cohort_batches_replay_delay_check", sql`replay_delay_hours >= 0`),
  check("cohort_batches_access_expiry_check", sql`access_expiry_months >= 0`),
]);

/** Students enrolled inside each cohort batch. */
export const batch_students = lms.table("batch_students", {
  batch_id: text().notNull(),
  student_id: uuid().notNull(),
  status: text().default("Active").notNull(),
  notes: text().default("").notNull(),
  enrolled_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
  updated_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  primaryKey({ columns: [table.batch_id, table.student_id], name: "batch_students_pkey" }),
  index("batch_students_student_idx").using("btree", table.student_id),
  foreignKey({
    columns: [table.batch_id],
    foreignColumns: [cohort_batches.id],
    name: "batch_students_batch_id_fkey",
  }).onDelete("cascade"),
  foreignKey({
    columns: [table.student_id],
    foreignColumns: [profiles.id],
    name: "batch_students_student_id_fkey",
  }).onDelete("cascade"),
  check("batch_students_status_check", sql`status = ANY (ARRAY['Active'::text, 'Waitlisted'::text, 'Completed'::text, 'Paused'::text, 'At Risk'::text])`),
]);

/** Explicit assignments replace authorization based on display names. */
export const course_teachers = lms.table("course_teachers", {
  course_id: text().notNull().references(() => courses.id, { onDelete: "cascade" }),
  teacher_id: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
  assigned_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (t) => [primaryKey({ columns: [t.course_id, t.teacher_id] }), index("course_teachers_teacher_idx").on(t.teacher_id)]);

export const batch_teachers = lms.table("batch_teachers", {
  batch_id: text().notNull().references(() => cohort_batches.id, { onDelete: "cascade" }),
  teacher_id: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
  assigned_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (t) => [primaryKey({ columns: [t.batch_id, t.teacher_id] }), index("batch_teachers_teacher_idx").on(t.teacher_id)]);

export const audit_events = lms.table("audit_events", {
  id: uuid().defaultRandom().primaryKey(),
  actor_id: uuid().references(() => users.id, { onDelete: "set null" }),
  actor_role: text().notNull(),
  action: text().notNull(),
  target: text().notNull(),
  outcome: text().notNull(),
  /** Client address of the request that caused the event; null for background jobs and events from before it was kept. */
  ip: text().$defaultFn(() => requestIp() ?? sql`null`),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (t) => [index("audit_events_time_idx").on(t.created_at)]);

export const upload_intents = lms.table("upload_intents", {
  key: text().primaryKey(),
  owner_id: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
  bucket: text().notNull(),
  content_type: text().notNull(),
  expected_bytes: bigint({ mode: "number" }).notNull(),
  max_bytes: bigint({ mode: "number" }).notNull(),
  state: text().default("pending").notNull(),
  expires_at: timestamp({ withTimezone: true, mode: "date" }).notNull(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (t) => [check("upload_intent_state", sql`${t.state} in ('pending','verified','quarantined')`)]);

// Immutable upload identities. A lesson selects one ready asset; replacing it never rewrites another lesson.
export const media_assets = lms.table("media_assets", {
  session_id: text().references(() => live_sessions.id),
  id: text().primaryKey(),
  /** Course library uploads carry a course. Batch-only videos carry a batch instead. */
  course_id: text().references(() => courses.id, { onDelete: "cascade" }),
  batch_id: text().references(() => cohort_batches.id, { onDelete: "cascade" }),
  owner_id: uuid().notNull().references(() => users.id),
  /** The lesson this upload was made for. The worker attaches the video there once it is ready. */
  target_lesson_id: text().references(() => lessons.id, { onDelete: "set null" }),
  source_key: text().notNull().unique(),
  state: text().notNull().default("uploading"),
  duration_seconds: integer(),
  transcript: jsonb().$type<{ start: number; end: number; text: string }[]>().notNull().default([]),
  draft_chapters: jsonb().$type<{ start: number; title: string }[]>().notNull().default([]),
  /** Which speech-to-text model made the transcript, e.g. "Groq · whisper-large-v3-turbo" or "Local · whisper-base". Null: no audio, or made before this was recorded. */
  transcript_model: text(),
  /** The best still from the video (storage key), used as the course cover. */
  poster_key: text(),
  error: text(),
  created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, t => [check("media_asset_state", sql`${t.state} in ('uploading','queued','processing','failed','ready')`), check("media_asset_scope", sql`${t.course_id} is not null or ${t.batch_id} is not null or ${t.session_id} is not null`)]);
export const media_variants = lms.table("media_variants", {
  asset_id: text().notNull().references(() => media_assets.id, { onDelete: "cascade" }),
  quality: text().notNull(), key: text().notNull().unique(),
  bytes: bigint({ mode: "number" }).notNull(), height: integer().notNull(),
}, t => [primaryKey({ columns: [t.asset_id, t.quality] })]);
export const processing_jobs = lms.table("processing_jobs", {
  id: text().primaryKey(), asset_id: text().notNull().unique().references(() => media_assets.id, { onDelete: "cascade" }),
  state: text().notNull().default("queued"), attempts: integer().notNull().default(0),
  max_attempts: integer().notNull().default(3), lease_token: text(), lease_until: timestamp({ withTimezone: true }),
  available_at: timestamp({ withTimezone: true }).notNull().defaultNow(), error: text(),
  created_at: timestamp({ withTimezone: true }).notNull().defaultNow(), completed_at: timestamp({ withTimezone: true }),
  /** When the current attempt started, and how far it has got (0-100), for the uploads page. */
  started_at: timestamp({ withTimezone: true }), progress: integer().notNull().default(0),
}, t => [index("processing_jobs_claim_idx").on(t.state, t.available_at), check("processing_job_state", sql`${t.state} in ('queued','processing','failed','ready')`)]);

// Source-aware grants are authoritative. enrollments is a compatibility projection, never payment history.
export const entitlement_grants = lms.table("entitlement_grants", {
  id: text().primaryKey(), student_id: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
  course_id: text().notNull().references(() => courses.id, { onDelete: "cascade" }),
  offer_id: text().references(() => course_offers.id), batch_id: text().references(() => cohort_batches.id),
  source_type: text().notNull(), source_id: text().notNull(),
  starts_at: timestamp({ withTimezone: true }).notNull().defaultNow(), expires_at: timestamp({ withTimezone: true }),
  revoked_at: timestamp({ withTimezone: true }), created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, t => [unique("grant_source_key").on(t.student_id, t.course_id, t.source_type, t.source_id), index("grant_access_idx").on(t.student_id, t.course_id, t.batch_id)]);
export const batch_registrations = lms.table("batch_registrations", {
  id: text().primaryKey(), batch_id: text().notNull().references(() => cohort_batches.id),
  student_id: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
  state: text().notNull(), source_type: text().notNull().default("manual"), order_id: text(),
  paid_at: timestamp({ withTimezone: true }), confirmed_at: timestamp({ withTimezone: true }),
  created_at: timestamp({ withTimezone: true }).notNull().defaultNow(), updated_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, t => [unique("registration_batch_student_key").on(t.batch_id, t.student_id), check("registration_state", sql`${t.state} in ('confirmed','waitlisted','paused','cancelled')`)]);
export const seat_reservations = lms.table("seat_reservations", {
  id: text().primaryKey(), batch_id: text().references(() => cohort_batches.id),
  course_id: text().references(() => courses.id), offer_id: text().references(() => course_offers.id),
  student_id: uuid().notNull().references(() => users.id, { onDelete: "cascade" }), order_id: text().unique(),
  state: text().notNull().default("active"), expires_at: timestamp({ withTimezone: true }).notNull(),
  created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, t => [index("reservations_batch_idx").on(t.batch_id, t.state, t.expires_at), check("reservation_state", sql`${t.state} in ('active','converted','released')`)]);
// Session persistence is introduced here so lifecycle prerequisites can be enforced before schedule authoring in phase 6.
export const live_sessions = lms.table("live_sessions", {
  schedule_rule_id: text().references(() => schedule_rules.id), schedule_version: integer(), local_date: text(), timezone: text().notNull().default("Asia/Kolkata"),
  updated_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
  // No batch: a class an administrator set up on the Live classes page; its people are in session_invites.
  id: text().primaryKey(), batch_id: text().references(() => cohort_batches.id),
  teacher_id: uuid().references(() => users.id), occurrence_key: text().notNull().unique(), title: text().notNull(),
  starts_at: timestamp({ withTimezone: true }).notNull(), ends_at: timestamp({ withTimezone: true }).notNull(),
  status: text().notNull().default("Scheduled"), actual_start: timestamp({ withTimezone: true }), actual_end: timestamp({ withTimezone: true }),
  /** Learners wait until a host lets them in. */
  waiting_room: boolean().notNull().default(false),
  /** The whiteboard: closed, open with only hosts drawing, or open for everyone to draw. */
  board: text().notNull().default("off"),
  created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, t => [check("session_board", sql`${t.board} in ('off','hosts','everyone')`), index("sessions_batch_start_idx").on(t.batch_id, t.starts_at), check("session_dates", sql`${t.ends_at} > ${t.starts_at}`),
  check("session_status", sql`${t.status} in ('Scheduled','Live','Ended','Cancelled')`)]);
export const session_invites = lms.table("session_invites", {
  session_id: text().notNull().references(() => live_sessions.id, { onDelete: "cascade" }), user_id: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
  created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.session_id, t.user_id] }), index("session_invites_user_idx").on(t.user_id)]);

export const orders = lms.table("orders", {
  id: text().primaryKey(), student_id: uuid().notNull().references(() => users.id), offer_id: text().notNull().references(() => course_offers.id),
  course_id: text().references(() => courses.id), batch_id: text().references(() => cohort_batches.id),
  idempotency_key: text().notNull(), provider: text().notNull().default("razorpay"), provider_order_id: text().unique(),
  amount: integer().notNull(), currency: text().notNull().default("INR"), offer_title: text().notNull(), mode: text().notNull(),
  status: text().notNull().default("creating"), fulfilled_payment_id: text(), error: text(),
  expires_at: timestamp({ withTimezone: true }).notNull(), created_at: timestamp({ withTimezone: true }).notNull().defaultNow(), updated_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, t => [unique("checkout_idempotency_key").on(t.student_id, t.idempotency_key), index("orders_reconcile_idx").on(t.status, t.updated_at), check("order_amount", sql`${t.amount} > 0`)]);
export const payments = lms.table("payments", {
  id: text().primaryKey(), order_id: text().notNull().references(() => orders.id), provider_payment_id: text().notNull().unique(),
  amount: integer().notNull(), currency: text().notNull(), status: text().notNull(), method: text(), captured_at: timestamp({ withTimezone: true }),
  refunded_amount: integer().notNull().default(0), created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
});
export const payment_events = lms.table("payment_events", {
  id: text().primaryKey(), provider: text().notNull().default("razorpay"), event_id: text().notNull(), body_hash: text().notNull(), kind: text().notNull(),
  payment_id: text(), refund_id: text(), state: text().notNull().default("pending"), attempts: integer().notNull().default(0),
  available_at: timestamp({ withTimezone: true }).notNull().defaultNow(), lease_token: text(), lease_until: timestamp({ withTimezone: true }),
  error: text(), created_at: timestamp({ withTimezone: true }).notNull().defaultNow(), processed_at: timestamp({ withTimezone: true }),
}, t => [unique("payment_event_identity").on(t.provider, t.event_id), index("payment_event_queue_idx").on(t.state, t.available_at)]);
export const refunds = lms.table("refunds", {
  id: text().primaryKey(), payment_id: text().notNull().unique().references(() => payments.id), order_id: text().notNull().references(() => orders.id),
  provider_refund_id: text().unique(), amount: integer().notNull(), currency: text().notNull(), reason: text().notNull(), actor_id: uuid().references(() => users.id),
  status: text().notNull().default("pending"), attempts: integer().notNull().default(0), lease_token: text(), lease_until: timestamp({ withTimezone: true }),
  available_at: timestamp({ withTimezone: true }).notNull().defaultNow(), error: text(), created_at: timestamp({ withTimezone: true }).notNull().defaultNow(), confirmed_at: timestamp({ withTimezone: true }),
  // Bumped when an admin retries a refund the provider rejected, so the retry sends a new idempotency key.
  retry_round: integer().notNull().default(0),
}, t => [index("refund_queue_idx").on(t.status, t.available_at)]);

/** A student's submitted code for a code lesson, with the check results their browser reported. */
export const code_submissions = lms.table("code_submissions", {
  id: text().primaryKey(),
  lesson_id: text().notNull().references(() => lessons.id, { onDelete: "cascade" }),
  student_id: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
  code: text().notNull(),
  results: jsonb().notNull(),
  passed: integer().notNull(),
  total: integer().notNull(),
  created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, t => [index("code_submissions_lesson_student_idx").on(t.lesson_id, t.student_id, t.created_at)]);

export const lesson_revisions = lms.table("lesson_revisions", {
  id: text().primaryKey(), lesson_id: text().notNull().references(() => lessons.id, { onDelete: "cascade" }),
  actor_id: uuid().references(() => users.id, { onDelete: "set null" }), action: text().notNull(), snapshot: jsonb().notNull(),
  created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, t => [index("lesson_revision_history_idx").on(t.lesson_id, t.created_at)]);

export const schedule_rules = lms.table("schedule_rules", {
  id: text().primaryKey(), batch_id: text().notNull().references(() => cohort_batches.id), version: integer().notNull().default(1),
  timezone: text().notNull(), weekdays: integer().array().notNull(), local_start: text().notNull(), duration_minutes: integer().notNull(),
  start_date: date({ mode: "string" }).notNull(), end_date: date({ mode: "string" }).notNull(), title: text().notNull(),
  teacher_id: uuid().references(() => users.id),
  active: boolean().notNull().default(true), generated_version: integer().notNull().default(0), generation_error: text(), available_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
  created_at: timestamp({ withTimezone: true }).notNull().defaultNow(), updated_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, t => [index("schedule_batch_idx").on(t.batch_id), check("schedule_duration", sql`${t.duration_minutes}>0 and ${t.duration_minutes}<=720`)]);
export const schedule_rule_versions = lms.table("schedule_rule_versions", {
  rule_id: text().notNull().references(() => schedule_rules.id), version: integer().notNull(), snapshot: jsonb().notNull(),
  actor_id: uuid().references(() => users.id), created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.rule_id,t.version] })]);
export const schedule_exceptions = lms.table("schedule_exceptions", {
  occurrence_key: text().primaryKey(), rule_id: text().references(() => schedule_rules.id), session_id: text().notNull().references(() => live_sessions.id),
  action: text().notNull(), starts_at: timestamp({ withTimezone: true }), ends_at: timestamp({ withTimezone: true }), reason: text().notNull(),
  actor_id: uuid().references(() => users.id), created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
});
export const session_attendance = lms.table("session_attendance", {
  session_id: text().notNull().references(() => live_sessions.id), student_id: uuid().notNull().references(() => users.id),
  joined_at: timestamp({ withTimezone: true }).notNull().defaultNow(), last_joined_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
  join_clicks: integer().notNull().default(1),
}, t => [primaryKey({ columns: [t.session_id,t.student_id] }), index("attendance_student_idx").on(t.student_id)]);

/** QuantumLive presence, reported by the LiveKit server: one row per stay in the room. Verified attendance is the sum of stays. */
export const live_presence = lms.table("live_presence", {
  session_id: text().notNull().references(() => live_sessions.id, { onDelete: "cascade" }),
  user_id: uuid().notNull().references(() => users.id),
  joined_at: timestamp({ withTimezone: true }).notNull(),
  left_at: timestamp({ withTimezone: true }),
}, t => [primaryKey({ columns: [t.session_id, t.user_id, t.joined_at] }), index("live_presence_session_idx").on(t.session_id)]);

/** Class chat. A message with to_user_id is private to the two people. */
export const live_messages = lms.table("live_messages", {
  id: uuid().defaultRandom().primaryKey(),
  session_id: text().notNull().references(() => live_sessions.id, { onDelete: "cascade" }),
  user_id: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
  to_user_id: uuid().references(() => users.id, { onDelete: "cascade" }),
  kind: text().notNull().default("text"),
  /** The message, the document's name or the code's title. */
  body: text().notNull(),
  file: jsonb().$type<{ key: string; size: number }>(),
  code: jsonb().$type<{ source: string; output: string }>(),
  created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, t => [index("live_messages_session_idx").on(t.session_id, t.created_at), check("live_message_kind", sql`${t.kind} in ('text','file','code')`)]);
export const live_polls = lms.table("live_polls", {
  id: uuid().defaultRandom().primaryKey(),
  session_id: text().notNull().references(() => live_sessions.id, { onDelete: "cascade" }),
  user_id: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
  question: text().notNull(), options: jsonb().$type<string[]>().notNull(),
  closed_at: timestamp({ withTimezone: true }), created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, t => [index("live_polls_session_idx").on(t.session_id)]);
export const live_poll_votes = lms.table("live_poll_votes", {
  poll_id: uuid().notNull().references(() => live_polls.id, { onDelete: "cascade" }),
  user_id: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
  choice: integer().notNull(),
}, t => [primaryKey({ columns: [t.poll_id, t.user_id] })]);
/** Waiting room. asked_at moves while someone keeps waiting, so people who gave up drop off the host's list. */
export const live_admissions = lms.table("live_admissions", {
  session_id: text().notNull().references(() => live_sessions.id, { onDelete: "cascade" }),
  user_id: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
  state: text().notNull().default("waiting"), asked_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.session_id, t.user_id] }), check("live_admission_state", sql`${t.state} in ('waiting','admitted','denied')`)]);
/** Whiteboard strokes. Points are whole numbers from 0 to 10000 across and down the board. */
export const live_strokes = lms.table("live_strokes", {
  id: uuid().primaryKey(),
  session_id: text().notNull().references(() => live_sessions.id, { onDelete: "cascade" }),
  user_id: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
  color: text().notNull(), width: integer().notNull(), points: jsonb().$type<number[]>().notNull(),
  created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, t => [index("live_strokes_session_idx").on(t.session_id, t.created_at)]);
/**
 * The automatic class recording, uploaded in small pieces while the class runs so a closed browser loses only seconds.
 * One row per stretch of recording (a teacher who rejoins starts another); its pieces are files under folder. asset_id is
 * set when the class is over and the pieces are handed to the media worker.
 */
export const live_recording_segments = lms.table("live_recording_segments", {
  id: uuid().primaryKey(),
  session_id: text().notNull().references(() => live_sessions.id, { onDelete: "cascade" }),
  user_id: uuid().notNull().references(() => users.id),
  position: integer().notNull(), folder: text().notNull(),
  parts: integer().notNull().default(0), bytes: bigint({ mode: "number" }).notNull().default(0),
  started_at: timestamp({ withTimezone: true }).notNull().defaultNow(), last_seen_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
  ended_at: timestamp({ withTimezone: true }), asset_id: text().references(() => media_assets.id, { onDelete: "cascade" }),
}, t => [unique("live_recording_segment_position").on(t.session_id, t.position), index("live_recording_open_idx").on(t.session_id).where(sql`${t.asset_id} is null`)]);

export const recordings = lms.table("recordings", {
  /** session_id is null for a batch-only video uploaded outside a live class; batch_id for a class an administrator set up without a batch. */
  id: text().primaryKey(), session_id: text().unique().references(() => live_sessions.id), batch_id: text().references(() => cohort_batches.id),
  asset_id: text().notNull().unique().references(() => media_assets.id), title: text().notNull(), summary: text().notNull().default(""),
  status: text().notNull().default("Draft"), version: integer().notNull().default(1), chapters_initialized: boolean().notNull().default(false),
  release_at: timestamp({ withTimezone: true }).notNull(), expires_at: timestamp({ withTimezone: true }).notNull(),
  published_at: timestamp({ withTimezone: true }), published_by: uuid().references(() => users.id),
  created_at: timestamp({ withTimezone: true }).notNull().defaultNow(), updated_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, t => [check("recording_status", sql`${t.status} in ('Draft','Published','Archived')`), check("recording_window", sql`${t.expires_at}>${t.release_at}`), check("recording_scope", sql`${t.session_id} is not null or ${t.batch_id} is not null`)]);
export const recording_chapters = lms.table("recording_chapters", {
  id: text().primaryKey(), recording_id: text().notNull().references(() => recordings.id), position: integer().notNull(),
  title: text().notNull(), start_seconds: integer().notNull(), end_seconds: integer().notNull(),
}, t => [unique("recording_chapter_position").on(t.recording_id,t.position), check("recording_chapter_times", sql`${t.start_seconds}>=0 and ${t.end_seconds}>${t.start_seconds}`)]);
export const recording_revisions = lms.table("recording_revisions", {
  id: text().primaryKey(), recording_id: text().notNull().references(() => recordings.id), version: integer().notNull(), snapshot: jsonb().notNull(),
  actor_id: uuid().references(() => users.id, { onDelete: "set null" }), created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, t => [unique("recording_revision_version").on(t.recording_id,t.version)]);

/** Reusable authoring drafts. Published offerings contain immutable grading instances. */
export const assessment_definitions = lms.table("assessment_definitions", {
  id: uuid().defaultRandom().primaryKey(), course_id: text().notNull().references(() => courses.id),
  kind: text().notNull(), title: text().notNull(), description: text().notNull().default(""),
  version: integer().notNull().default(1), status: text().notNull().default("Draft"), config: jsonb().notNull().default({}),
  created_by: uuid().references(() => users.id, { onDelete: "set null" }), updated_at: timestamp({withTimezone:true}).notNull().defaultNow(),
}, t => [check("assessment_definition_kind",sql`${t.kind} in ('quiz','assignment')`),check("assessment_definition_status",sql`${t.status} in ('Draft','Published','Archived')`)]);
export const assessment_definition_versions = lms.table("assessment_definition_versions", {
  id: uuid().defaultRandom().primaryKey(), definition_id: uuid().notNull().references(() => assessment_definitions.id), version: integer().notNull(),
  snapshot: jsonb().notNull(), created_at: timestamp({withTimezone:true}).notNull().defaultNow(),
}, t => [unique("assessment_definition_version_key").on(t.definition_id,t.version)]);
export const assessment_offerings = lms.table("assessment_offerings", {
  id: uuid().defaultRandom().primaryKey(), definition_id: uuid().references(() => assessment_definitions.id), definition_version: integer(),
  course_id: text().notNull().references(() => courses.id), batch_id: text().references(() => cohort_batches.id), offer_id: text().references(() => course_offers.id),
  context: text().notNull(), title: text().notNull(), quiz_id: text().references(() => quizzes.id), assignment_id: text().references(() => assignments.id),
  required: boolean().notNull().default(true), passing_pct: integer().notNull().default(40), max_attempts: integer().notNull().default(1),
  available_from: timestamp({withTimezone:true}), due_at: timestamp({withTimezone:true}), days_after_enrollment: integer(),
  status: text().notNull().default("Published"), created_at: timestamp({withTimezone:true}).notNull().defaultNow(),
}, t => [unique("assessment_offering_quiz_key").on(t.quiz_id),unique("assessment_offering_assignment_key").on(t.assignment_id),
  check("assessment_offering_instance",sql`(${t.quiz_id} is not null)::int + (${t.assignment_id} is not null)::int = 1`),
  check("assessment_offering_context",sql`(${t.context}='batch' and ${t.batch_id} is not null and ${t.offer_id} is null) or (${t.context}='self_paced' and ${t.offer_id} is not null and ${t.batch_id} is null) or (${t.context}='legacy' and ${t.offer_id} is null and ${t.batch_id} is null)`),
  check("assessment_offering_limits",sql`${t.passing_pct} between 0 and 100 and ${t.max_attempts} between 1 and 20 and (${t.days_after_enrollment} is null or ${t.days_after_enrollment} between 1 and 3650)`),
  check("assessment_offering_status",sql`${t.status} in ('Published','Archived')`),index("assessment_offering_context_idx").on(t.course_id,t.batch_id,t.offer_id)]);
export const completion_policies = lms.table("completion_policies", {
  id: uuid().defaultRandom().primaryKey(), course_id: text().notNull().references(() => courses.id), context_key: text().notNull(),
  version: integer().notNull(), rules: jsonb().notNull(), created_by: uuid().references(() => users.id,{onDelete:"set null"}), created_at: timestamp({withTimezone:true}).notNull().defaultNow(),
},t=>[unique("completion_policy_version_key").on(t.context_key,t.version)]);
export const completions = lms.table("completions", {
  id: uuid().defaultRandom().primaryKey(), student_id: uuid().notNull().references(()=>users.id,{onDelete:"cascade"}), course_id: text().notNull().references(()=>courses.id),
  context_key: text().notNull(), batch_id: text().references(()=>cohort_batches.id), offer_id: text().references(()=>course_offers.id), revision: integer().notNull().default(1),
  policy_id: uuid().notNull().references(()=>completion_policies.id), policy_snapshot: jsonb().notNull(), evidence: jsonb().notNull(), completed_at: timestamp({withTimezone:true}).notNull().defaultNow(),
},t=>[unique("completion_student_context_revision_key").on(t.student_id,t.context_key,t.revision)]);
export const completion_credentials = lms.table("completion_credentials", {
  id: uuid().defaultRandom().primaryKey(), completion_id: uuid().references(()=>completions.id), student_id: uuid().notNull().references(()=>users.id,{onDelete:"cascade"}),
  course_id: text().references(()=>courses.id), credential_id: text().notNull(), title: text().notNull(), course_title: text().notNull(), grade: text().notNull().default("Completed"),
  skills: text().array().notNull().default(sql`'{}'::text[]`), issued_at: timestamp({withTimezone:true}).notNull().defaultNow(),
  revoked_at: timestamp({withTimezone:true}), revocation_reason: text(), replaces_id: uuid(), issue_reason: text().notNull().default("Policy satisfied"),
},t=>[unique("completion_credential_identifier_key").on(t.credential_id),unique("completion_credential_completion_key").on(t.completion_id),
  unique("completion_credential_replaces_key").on(t.replaces_id),foreignKey({columns:[t.replaces_id],foreignColumns:[t.id]}),index("completion_credential_student_idx").on(t.student_id)]);
export const completion_checks = lms.table("completion_checks", {
  student_id: uuid().notNull().references(()=>users.id,{onDelete:"cascade"}), course_id: text().notNull().references(()=>courses.id,{onDelete:"cascade"}),
  requested_version: integer().notNull().default(1), processed_version: integer().notNull().default(0), error: text(), available_at: timestamp({withTimezone:true}).notNull().defaultNow(),
},t=>[primaryKey({columns:[t.student_id,t.course_id]})]);
export const completion_events = lms.table("completion_events", {
  id: uuid().defaultRandom().primaryKey(), completion_id: uuid().notNull().references(()=>completions.id), kind: text().notNull(),
  processed_at: timestamp({withTimezone:true}), created_at: timestamp({withTimezone:true}).notNull().defaultNow(),
},t=>[unique("completion_event_kind_key").on(t.completion_id,t.kind)]);

/** Placement access is earned by a policy completion, separate from course media access. */
export const placement_tracks = lms.table("placement_tracks", {
  id: uuid().defaultRandom().primaryKey(),course_id:text().notNull().references(()=>courses.id),title:text().notNull(),description:text().notNull().default(""),
  active:boolean().notNull().default(true),auto_enroll:boolean().notNull().default(true),eligible_modes:text().array().notNull().default(sql`ARRAY['live','self_paced']::text[]`),version:integer().notNull().default(1),created_at:timestamp({withTimezone:true}).notNull().defaultNow(),
},t=>[unique("placement_track_course_key").on(t.course_id),check("placement_track_modes",sql`cardinality(${t.eligible_modes})>0 and ${t.eligible_modes}<@ARRAY['live','self_paced']::text[]`)]);
export const placement_memberships = lms.table("placement_memberships", {
  id:uuid().defaultRandom().primaryKey(),track_id:uuid().notNull().references(()=>placement_tracks.id),student_id:uuid().notNull().references(()=>users.id),completion_id:uuid().notNull().references(()=>completions.id),
  eligibility:text().notNull().default("Eligible"),status:text().notNull().default("Active"),mentor_id:uuid().references(()=>users.id,{onDelete:"set null"}),version:integer().notNull().default(1),
  eligible_at:timestamp({withTimezone:true}).notNull().defaultNow(),updated_at:timestamp({withTimezone:true}).notNull().defaultNow(),
},t=>[unique("placement_membership_student_track_key").on(t.student_id,t.track_id),check("placement_eligibility",sql`${t.eligibility} in ('Eligible','Revoked')`),check("placement_membership_status",sql`${t.status} in ('Active','Placed','Closed')`),index("placement_mentor_idx").on(t.mentor_id,t.status)]);
export const placement_jobs = lms.table("placement_jobs", {
  id:uuid().defaultRandom().primaryKey(),track_id:uuid().notNull().references(()=>placement_tracks.id),title:text().notNull(),company:text().notNull(),location:text().notNull(),
  work_mode:text().notNull().default("Remote"),employment_type:text().notNull().default("Full-time"),description:text().notNull(),requirements:text().notNull().default(""),
  status:text().notNull().default("Draft"),closes_at:timestamp({withTimezone:true}),version:integer().notNull().default(1),created_by:uuid().references(()=>users.id,{onDelete:"set null"}),created_at:timestamp({withTimezone:true}).notNull().defaultNow(),updated_at:timestamp({withTimezone:true}).notNull().defaultNow(),
},t=>[check("placement_job_status",sql`${t.status} in ('Draft','Published','Closed')`),check("placement_job_mode",sql`${t.work_mode} in ('Remote','Hybrid','On-site')`),index("placement_jobs_track_idx").on(t.track_id,t.status)]);
export const job_applications = lms.table("job_applications", {
  id:uuid().defaultRandom().primaryKey(),job_id:uuid().notNull().references(()=>placement_jobs.id),membership_id:uuid().notNull().references(()=>placement_memberships.id),student_id:uuid().notNull().references(()=>users.id),
  resume_student_id:uuid().references(()=>resumes.student_id,{onDelete:"set null"}),resume_snapshot:jsonb().notNull(),resume_updated_at:timestamp({withTimezone:true}).notNull(),cover_note:text().notNull().default(""),
  status:text().notNull().default("Submitted"),version:integer().notNull().default(1),submitted_at:timestamp({withTimezone:true}).notNull().defaultNow(),updated_at:timestamp({withTimezone:true}).notNull().defaultNow(),
},t=>[unique("job_application_student_job_key").on(t.student_id,t.job_id),check("job_application_status",sql`${t.status} in ('Submitted','Reviewing','Shortlisted','Interview','Offered','Placed','Rejected','Withdrawn')`),index("job_application_membership_idx").on(t.membership_id,t.status)]);
export const job_application_events = lms.table("job_application_events", {
  id:uuid().defaultRandom().primaryKey(),application_id:uuid().notNull().references(()=>job_applications.id),version:integer().notNull(),status:text().notNull(),note:text().notNull(),actor_id:uuid().references(()=>users.id,{onDelete:"set null"}),actor_role:text().notNull(),created_at:timestamp({withTimezone:true}).notNull().defaultNow(),
},t=>[unique("job_application_event_version_key").on(t.application_id,t.version)]);
export const placement_support_requests = lms.table("placement_support_requests", {
  id:uuid().defaultRandom().primaryKey(),membership_id:uuid().notNull().references(()=>placement_memberships.id),application_id:uuid().references(()=>job_applications.id),ticket_id:text().notNull().references(()=>support_tickets.id),created_at:timestamp({withTimezone:true}).notNull().defaultNow(),
},t=>[unique("placement_support_ticket_key").on(t.ticket_id)]);

/** Durable in-app delivery. Domain writes and enqueue share the same transaction. */
export const notification_outbox = lms.table("notification_outbox", {
  id: uuid().primaryKey().defaultRandom(), event_key: text().notNull().unique(), recipient_id: uuid().notNull().references(()=>users.id,{onDelete:"cascade"}),
  kind:text().notNull(), title:text().notNull(), message:text().notNull(), link:text(), preference:text(), guard:jsonb().notNull().default({}),
  available_at:timestamp({withTimezone:true}).notNull().defaultNow(), attempts:integer().notNull().default(0), last_error:text(),
  delivered_at:timestamp({withTimezone:true}), skipped_at:timestamp({withTimezone:true}), created_at:timestamp({withTimezone:true}).notNull().defaultNow(),
},t=>[index("notification_outbox_pending_idx").on(t.available_at).where(sql`${t.delivered_at} is null and ${t.skipped_at} is null`)]);
export const realtime_events = lms.table("realtime_events", {
  id:uuid().primaryKey().defaultRandom(),channel:text().notNull(),event:text().notNull(),payload:jsonb().notNull(),sender:jsonb(),
  created_at:timestamp({withTimezone:true}).notNull().defaultNow(),expires_at:timestamp({withTimezone:true}).notNull(),
},t=>[index("realtime_events_expiry_idx").on(t.expires_at)]);
export const realtime_consumers = lms.table("realtime_consumers", {
  id:uuid().primaryKey(), started_at:timestamp({withTimezone:true}).notNull().defaultNow(), heartbeat_at:timestamp({withTimezone:true}).notNull().defaultNow(),
});
export const realtime_deliveries = lms.table("realtime_deliveries", {
  consumer_id:uuid().notNull().references(()=>realtime_consumers.id,{onDelete:"cascade"}),
  event_id:uuid().notNull().references(()=>realtime_events.id,{onDelete:"cascade"}),
},t=>[primaryKey({columns:[t.consumer_id,t.event_id]})]);

/**
 * Teacher actions that wait for an administrator. One open request per target; a decided request is kept as history.
 * recording.publish: target_id is the recording, target_version the reviewed version the teacher asked to publish.
 * session.reschedule: target_id is the class, proposed_* the new time. Classes have no version, so target_version is 1.
 */
export const approval_requests = lms.table("approval_requests", {
  id: uuid().primaryKey().defaultRandom(),
  kind: text().notNull(),
  target_id: text().notNull(),
  target_version: integer().notNull(),
  batch_id: text().references(() => cohort_batches.id, { onDelete: "set null" }),
  requested_by: uuid().references(() => users.id, { onDelete: "set null" }),
  note: text().notNull().default(""),
  proposed_starts_at: timestamp({ withTimezone: true }),
  proposed_ends_at: timestamp({ withTimezone: true }),
  state: text().notNull().default("Pending"),
  decided_by: uuid().references(() => users.id, { onDelete: "set null" }),
  decision_note: text().notNull().default(""),
  decided_at: timestamp({ withTimezone: true }),
  created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
  updated_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, t => [
  check("approval_kind", sql`${t.kind} in ('recording.publish','session.reschedule')`),
  check("approval_proposed_time", sql`${t.kind} <> 'session.reschedule' or (${t.proposed_ends_at} > ${t.proposed_starts_at}) is true`),
  check("approval_state", sql`${t.state} in ('Pending','Approved','Rejected','Withdrawn','Superseded')`),
  check("approval_decision", sql`(${t.state}='Pending') = (${t.decided_at} is null)`),
  uniqueIndex("approval_one_open_per_target").on(t.kind, t.target_id).where(sql`${t.state}='Pending'`),
  index("approval_state_time_idx").on(t.state, t.created_at),
  index("approval_target_idx").on(t.kind, t.target_id, t.created_at),
]);
