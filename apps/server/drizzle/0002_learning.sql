SET lock_timeout = '5s';--> statement-breakpoint
SET statement_timeout = '60s';--> statement-breakpoint
CREATE TABLE "checkpoint_answers" (
	"user_id" text NOT NULL,
	"path" text NOT NULL,
	"lesson" text NOT NULL,
	"question_id" text NOT NULL,
	"answer" jsonb NOT NULL,
	"correct" boolean NOT NULL,
	"answered_at" timestamp with time zone NOT NULL,
	CONSTRAINT "checkpoint_answers_user_id_path_lesson_question_id_pk" PRIMARY KEY("user_id","path","lesson","question_id")
);
--> statement-breakpoint
CREATE TABLE "item_progress" (
	"user_id" text NOT NULL,
	"kind" text NOT NULL,
	"path" text NOT NULL,
	"item" text NOT NULL,
	"state" text NOT NULL,
	"completed_at" timestamp with time zone,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "item_progress_user_id_kind_path_item_pk" PRIMARY KEY("user_id","kind","path","item"),
	CONSTRAINT "item_progress_kind" CHECK ("item_progress"."kind" in ('lesson', 'lab')),
	CONSTRAINT "item_progress_state" CHECK ("item_progress"."state" in ('in_progress', 'complete'))
);
--> statement-breakpoint
ALTER TABLE "checkpoint_answers" ADD CONSTRAINT "checkpoint_answers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_progress" ADD CONSTRAINT "item_progress_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;