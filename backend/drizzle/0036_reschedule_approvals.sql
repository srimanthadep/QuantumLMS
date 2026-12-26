ALTER TABLE "lms"."approval_requests" DROP CONSTRAINT "approval_kind";--> statement-breakpoint
ALTER TABLE "lms"."approval_requests" ADD COLUMN "proposed_starts_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "lms"."approval_requests" ADD COLUMN "proposed_ends_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "lms"."approval_requests" ADD CONSTRAINT "approval_proposed_time" CHECK ("lms"."approval_requests"."kind" <> 'session.reschedule' or ("lms"."approval_requests"."proposed_ends_at" > "lms"."approval_requests"."proposed_starts_at") is true);--> statement-breakpoint
ALTER TABLE "lms"."approval_requests" ADD CONSTRAINT "approval_kind" CHECK ("lms"."approval_requests"."kind" in ('recording.publish','session.reschedule'));