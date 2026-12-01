SET lock_timeout = '5s';--> statement-breakpoint
SET statement_timeout = '60s';--> statement-breakpoint
CREATE TABLE "step_progress" (
	"user_id" text NOT NULL,
	"lab" text NOT NULL,
	"step" text NOT NULL,
	"met_at" timestamp with time zone NOT NULL,
	CONSTRAINT "step_progress_user_id_lab_step_pk" PRIMARY KEY("user_id","lab","step")
);
--> statement-breakpoint
ALTER TABLE "step_progress" ADD CONSTRAINT "step_progress_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;