CREATE TABLE "lms"."live_presence" (
	"session_id" text NOT NULL,
	"user_id" uuid NOT NULL,
	"joined_at" timestamp with time zone NOT NULL,
	"left_at" timestamp with time zone,
	CONSTRAINT "live_presence_session_id_user_id_joined_at_pk" PRIMARY KEY("session_id","user_id","joined_at")
);
--> statement-breakpoint
ALTER TABLE "lms"."live_presence" ADD CONSTRAINT "live_presence_session_id_live_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "lms"."live_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lms"."live_presence" ADD CONSTRAINT "live_presence_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "lms"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "live_presence_session_idx" ON "lms"."live_presence" USING btree ("session_id");