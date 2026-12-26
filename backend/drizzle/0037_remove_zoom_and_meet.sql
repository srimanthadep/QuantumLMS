ALTER TABLE "lms"."recording_provider_events" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "lms"."recording_provider_events" CASCADE;--> statement-breakpoint
ALTER TABLE "lms"."recordings" DROP CONSTRAINT "recordings_provider_event_id_unique";--> statement-breakpoint
ALTER TABLE "lms"."cohort_batches" DROP CONSTRAINT "batch_provider";--> statement-breakpoint
ALTER TABLE "lms"."cohort_batches" DROP CONSTRAINT "cohort_batches_meeting_url_check";--> statement-breakpoint
ALTER TABLE "lms"."live_sessions" DROP CONSTRAINT "session_provider";--> statement-breakpoint
ALTER TABLE "lms"."recordings" DROP CONSTRAINT IF EXISTS "recordings_provider_event_id_recording_provider_events_id_fk";
--> statement-breakpoint
ALTER TABLE "lms"."cohort_batches" DROP COLUMN "live_provider";--> statement-breakpoint
ALTER TABLE "lms"."cohort_batches" DROP COLUMN "default_host_url";--> statement-breakpoint
ALTER TABLE "lms"."cohort_batches" DROP COLUMN "default_passcode";--> statement-breakpoint
ALTER TABLE "lms"."cohort_batches" DROP COLUMN "meeting_url";--> statement-breakpoint
ALTER TABLE "lms"."live_sessions" DROP COLUMN "provider";--> statement-breakpoint
ALTER TABLE "lms"."live_sessions" DROP COLUMN "join_url";--> statement-breakpoint
ALTER TABLE "lms"."live_sessions" DROP COLUMN "host_url";--> statement-breakpoint
ALTER TABLE "lms"."live_sessions" DROP COLUMN "passcode";--> statement-breakpoint
ALTER TABLE "lms"."recordings" DROP COLUMN "provider_event_id";--> statement-breakpoint
ALTER TABLE "lms"."schedule_rules" DROP COLUMN "provider";--> statement-breakpoint
ALTER TABLE "lms"."schedule_rules" DROP COLUMN "join_url";--> statement-breakpoint
ALTER TABLE "lms"."schedule_rules" DROP COLUMN "host_url";--> statement-breakpoint
ALTER TABLE "lms"."schedule_rules" DROP COLUMN "passcode";