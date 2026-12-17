-- Earned legacy certificates become credentials so their share links keep verifying. In-progress rows are now derived from enrollments.
INSERT INTO "lms"."completion_credentials" ("student_id", "course_id", "credential_id", "title", "course_title", "grade", "skills", "issued_at", "issue_reason")
SELECT c."student_id", c."course_id", c."credential_id", c."title", c."course_title", c."grade", c."skills", c."issued_at", 'Migrated from legacy certificates'
FROM "lms"."certificates" c
WHERE c."status" = 'Earned' AND NOT EXISTS (SELECT 1 FROM "lms"."completion_credentials" cc WHERE cc."credential_id" = c."credential_id");--> statement-breakpoint
DROP TABLE "lms"."certificates" CASCADE;--> statement-breakpoint
DROP TABLE "lms"."timetable_slots" CASCADE;