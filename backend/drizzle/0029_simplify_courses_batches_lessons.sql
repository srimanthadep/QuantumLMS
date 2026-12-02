ALTER TABLE "lms"."cohort_batches" DROP CONSTRAINT "cohort_batches_features_check";--> statement-breakpoint
ALTER TABLE "lms"."cohort_batches" DROP CONSTRAINT "cohort_batches_status_check";--> statement-breakpoint
ALTER TABLE "lms"."lessons" DROP CONSTRAINT "lessons_type_check";--> statement-breakpoint
-- Lab lessons were text lessons like Reading: fold them in before the type list loses 'lab'.
UPDATE "lms"."lessons" SET "type" = 'reading' WHERE "type" = 'lab';--> statement-breakpoint
-- The text dates go away; batches without a live window get one from them first (start of the first day to the end of the last, in the batch timezone).
UPDATE "lms"."cohort_batches" SET
  "starts_at" = coalesce("starts_at", CASE WHEN "start_date" ~ '^\d{4}-\d{2}-\d{2}$' THEN ("start_date"::date)::timestamp AT TIME ZONE "timezone" END),
  "ends_at" = coalesce("ends_at", CASE WHEN "end_date" ~ '^\d{4}-\d{2}-\d{2}$' THEN ("end_date"::date + 1)::timestamp AT TIME ZONE "timezone" END)
WHERE "starts_at" IS NULL OR "ends_at" IS NULL;--> statement-breakpoint
ALTER TABLE "lms"."cohort_batches" DROP COLUMN "start_date";--> statement-breakpoint
ALTER TABLE "lms"."cohort_batches" DROP COLUMN "end_date";--> statement-breakpoint
ALTER TABLE "lms"."cohort_batches" DROP COLUMN "features";--> statement-breakpoint
ALTER TABLE "lms"."cohort_batches" DROP COLUMN "status";--> statement-breakpoint
ALTER TABLE "lms"."courses" DROP COLUMN "rating";--> statement-breakpoint
ALTER TABLE "lms"."courses" DROP COLUMN "reviews";--> statement-breakpoint
ALTER TABLE "lms"."lessons" DROP COLUMN "duration";--> statement-breakpoint
ALTER TABLE "lms"."lessons" ADD CONSTRAINT "lessons_type_check" CHECK (type = ANY (ARRAY['video'::text, 'reading'::text, 'slides'::text, 'notes'::text, 'code'::text]));