CREATE TABLE "lms"."support_chats" (
	"student_id" uuid PRIMARY KEY NOT NULL,
	"resolved_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "lms"."support_chat_messages" ADD COLUMN "agent_id" uuid;--> statement-breakpoint
ALTER TABLE "lms"."support_chats" ADD CONSTRAINT "support_chats_student_id_profiles_id_fk" FOREIGN KEY ("student_id") REFERENCES "lms"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lms"."support_chat_messages" ADD CONSTRAINT "support_chat_messages_agent_id_users_id_fk" FOREIGN KEY ("agent_id") REFERENCES "lms"."users"("id") ON DELETE set null ON UPDATE no action;