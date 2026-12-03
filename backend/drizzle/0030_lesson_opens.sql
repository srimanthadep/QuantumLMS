CREATE TABLE "lms"."lesson_opens" (
	"student_id" uuid NOT NULL,
	"lesson_id" text NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lesson_opens_student_id_lesson_id_pk" PRIMARY KEY("student_id","lesson_id")
);
--> statement-breakpoint
ALTER TABLE "lms"."lesson_opens" ADD CONSTRAINT "lesson_opens_student_id_profiles_id_fk" FOREIGN KEY ("student_id") REFERENCES "lms"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lms"."lesson_opens" ADD CONSTRAINT "lesson_opens_lesson_id_lessons_id_fk" FOREIGN KEY ("lesson_id") REFERENCES "lms"."lessons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Lessons already completed were opened.
INSERT INTO "lms"."lesson_opens" ("student_id", "lesson_id", "opened_at") SELECT "student_id", "lesson_id", "completed_at" FROM "lms"."lesson_progress" ON CONFLICT DO NOTHING;
