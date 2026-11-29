ALTER TABLE "lms"."users" DROP CONSTRAINT "users_cognito_sub_key";--> statement-breakpoint
ALTER TABLE "lms"."users" ADD COLUMN "auth_subject" text;--> statement-breakpoint
ALTER TABLE "lms"."users" ADD CONSTRAINT "users_auth_subject_key" UNIQUE("auth_subject");