ALTER TABLE "lms"."support_tickets" DROP CONSTRAINT "support_tickets_student_id_fkey";
--> statement-breakpoint
ALTER TABLE "lms"."ticket_replies" DROP CONSTRAINT "ticket_replies_author_id_fkey";
--> statement-breakpoint
ALTER TABLE "lms"."audit_events" ADD COLUMN "ip" text;--> statement-breakpoint
ALTER TABLE "lms"."support_tickets" ADD CONSTRAINT "support_tickets_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "lms"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lms"."ticket_replies" ADD CONSTRAINT "ticket_replies_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "lms"."users"("id") ON DELETE set null ON UPDATE no action;