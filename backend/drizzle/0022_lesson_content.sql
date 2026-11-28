CREATE TABLE "lms"."code_submissions" (
	"id" text PRIMARY KEY NOT NULL,
	"lesson_id" text NOT NULL,
	"student_id" uuid NOT NULL,
	"code" text NOT NULL,
	"results" jsonb NOT NULL,
	"passed" integer NOT NULL,
	"total" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "lms"."lessons" DROP CONSTRAINT "lessons_type_check";--> statement-breakpoint
ALTER TABLE "lms"."lessons" ADD COLUMN "content_key" text;--> statement-breakpoint
ALTER TABLE "lms"."lessons" ADD COLUMN "content" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "lms"."code_submissions" ADD CONSTRAINT "code_submissions_lesson_id_lessons_id_fk" FOREIGN KEY ("lesson_id") REFERENCES "lms"."lessons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lms"."code_submissions" ADD CONSTRAINT "code_submissions_student_id_users_id_fk" FOREIGN KEY ("student_id") REFERENCES "lms"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "code_submissions_lesson_student_idx" ON "lms"."code_submissions" USING btree ("lesson_id","student_id","created_at");--> statement-breakpoint
ALTER TABLE "lms"."lessons" ADD CONSTRAINT "lessons_type_check" CHECK (type = ANY (ARRAY['video'::text, 'reading'::text, 'lab'::text, 'slides'::text, 'notes'::text, 'code'::text]));