SET lock_timeout = '5s';--> statement-breakpoint
SET statement_timeout = '60s';--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "pass_reminders" boolean DEFAULT true NOT NULL;