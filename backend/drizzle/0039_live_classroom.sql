CREATE TABLE "lms"."live_admissions" (
	"session_id" text NOT NULL,
	"user_id" uuid NOT NULL,
	"state" text DEFAULT 'waiting' NOT NULL,
	"asked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "live_admissions_session_id_user_id_pk" PRIMARY KEY("session_id","user_id"),
	CONSTRAINT "live_admission_state" CHECK ("lms"."live_admissions"."state" in ('waiting','admitted','denied'))
);
--> statement-breakpoint
CREATE TABLE "lms"."live_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" text NOT NULL,
	"user_id" uuid NOT NULL,
	"to_user_id" uuid,
	"kind" text DEFAULT 'text' NOT NULL,
	"body" text NOT NULL,
	"file" jsonb,
	"code" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "live_message_kind" CHECK ("lms"."live_messages"."kind" in ('text','file','code'))
);
--> statement-breakpoint
CREATE TABLE "lms"."live_poll_votes" (
	"poll_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"choice" integer NOT NULL,
	CONSTRAINT "live_poll_votes_poll_id_user_id_pk" PRIMARY KEY("poll_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "lms"."live_polls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" text NOT NULL,
	"user_id" uuid NOT NULL,
	"question" text NOT NULL,
	"options" jsonb NOT NULL,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lms"."live_recording_segments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"session_id" text NOT NULL,
	"user_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"folder" text NOT NULL,
	"parts" integer DEFAULT 0 NOT NULL,
	"bytes" bigint DEFAULT 0 NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"asset_id" text,
	CONSTRAINT "live_recording_segment_position" UNIQUE("session_id","position")
);
--> statement-breakpoint
CREATE TABLE "lms"."live_strokes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"session_id" text NOT NULL,
	"user_id" uuid NOT NULL,
	"color" text NOT NULL,
	"width" integer NOT NULL,
	"points" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "lms"."media_assets" DROP CONSTRAINT "media_asset_scope";--> statement-breakpoint
ALTER TABLE "lms"."recordings" ALTER COLUMN "batch_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "lms"."live_sessions" ADD COLUMN "waiting_room" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "lms"."live_sessions" ADD COLUMN "board" text DEFAULT 'off' NOT NULL;--> statement-breakpoint
ALTER TABLE "lms"."users" ADD COLUMN "can_share_files" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "lms"."live_admissions" ADD CONSTRAINT "live_admissions_session_id_live_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "lms"."live_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lms"."live_admissions" ADD CONSTRAINT "live_admissions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "lms"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lms"."live_messages" ADD CONSTRAINT "live_messages_session_id_live_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "lms"."live_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lms"."live_messages" ADD CONSTRAINT "live_messages_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "lms"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lms"."live_messages" ADD CONSTRAINT "live_messages_to_user_id_users_id_fk" FOREIGN KEY ("to_user_id") REFERENCES "lms"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lms"."live_poll_votes" ADD CONSTRAINT "live_poll_votes_poll_id_live_polls_id_fk" FOREIGN KEY ("poll_id") REFERENCES "lms"."live_polls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lms"."live_poll_votes" ADD CONSTRAINT "live_poll_votes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "lms"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lms"."live_polls" ADD CONSTRAINT "live_polls_session_id_live_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "lms"."live_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lms"."live_polls" ADD CONSTRAINT "live_polls_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "lms"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lms"."live_recording_segments" ADD CONSTRAINT "live_recording_segments_session_id_live_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "lms"."live_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lms"."live_recording_segments" ADD CONSTRAINT "live_recording_segments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "lms"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lms"."live_recording_segments" ADD CONSTRAINT "live_recording_segments_asset_id_media_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "lms"."media_assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lms"."live_strokes" ADD CONSTRAINT "live_strokes_session_id_live_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "lms"."live_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lms"."live_strokes" ADD CONSTRAINT "live_strokes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "lms"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "live_messages_session_idx" ON "lms"."live_messages" USING btree ("session_id","created_at");--> statement-breakpoint
CREATE INDEX "live_polls_session_idx" ON "lms"."live_polls" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "live_recording_open_idx" ON "lms"."live_recording_segments" USING btree ("session_id") WHERE "lms"."live_recording_segments"."asset_id" is null;--> statement-breakpoint
CREATE INDEX "live_strokes_session_idx" ON "lms"."live_strokes" USING btree ("session_id","created_at");--> statement-breakpoint
ALTER TABLE "lms"."live_sessions" ADD CONSTRAINT "session_board" CHECK ("lms"."live_sessions"."board" in ('off','hosts','everyone'));--> statement-breakpoint
ALTER TABLE "lms"."media_assets" ADD CONSTRAINT "media_asset_scope" CHECK ("lms"."media_assets"."course_id" is not null or "lms"."media_assets"."batch_id" is not null or "lms"."media_assets"."session_id" is not null);--> statement-breakpoint
ALTER TABLE "lms"."recordings" ADD CONSTRAINT "recording_scope" CHECK ("lms"."recordings"."session_id" is not null or "lms"."recordings"."batch_id" is not null);