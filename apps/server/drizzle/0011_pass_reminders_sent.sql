SET lock_timeout = '5s';--> statement-breakpoint
SET statement_timeout = '60s';--> statement-breakpoint
CREATE TABLE "pass_reminders_sent" (
	"user_id" text NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"kind" text NOT NULL,
	"sent_at" timestamp with time zone NOT NULL,
	CONSTRAINT "pass_reminders_sent_user_id_ends_at_kind_pk" PRIMARY KEY("user_id","ends_at","kind")
);
--> statement-breakpoint
ALTER TABLE "pass_reminders_sent" ADD CONSTRAINT "pass_reminders_sent_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;