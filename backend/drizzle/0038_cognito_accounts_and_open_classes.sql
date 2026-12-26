CREATE TABLE "lms"."session_invites" (
	"session_id" text NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "session_invites_session_id_user_id_pk" PRIMARY KEY("session_id","user_id")
);
--> statement-breakpoint
DROP INDEX "lms"."users_email_key";--> statement-breakpoint
ALTER TABLE "lms"."live_sessions" ALTER COLUMN "batch_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "lms"."users" ADD COLUMN "username" text;--> statement-breakpoint
ALTER TABLE "lms"."session_invites" ADD CONSTRAINT "session_invites_session_id_live_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "lms"."live_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lms"."session_invites" ADD CONSTRAINT "session_invites_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "lms"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "session_invites_user_idx" ON "lms"."session_invites" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_role_key" ON "lms"."users" USING btree (lower("email"),"role");--> statement-breakpoint
ALTER TABLE "lms"."users" ADD CONSTRAINT "users_username_key" UNIQUE("username");--> statement-breakpoint
-- Clerk's ids are gone. These people keep their account: an administrator gives them a sign-in, or they sign up with the same email.
UPDATE "lms"."users" SET "auth_subject" = NULL WHERE "auth_subject" LIKE 'user\_%';
