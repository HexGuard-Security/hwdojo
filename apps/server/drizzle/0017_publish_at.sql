SET lock_timeout = '5s';--> statement-breakpoint
SET statement_timeout = '60s';--> statement-breakpoint
-- Publish at… (ticket #150): a schedule on the working Revision.
ALTER TABLE "content_revisions" ADD COLUMN "publish_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "content_revisions" ADD COLUMN "scheduled_by" text;--> statement-breakpoint
ALTER TABLE "content_revisions" ADD COLUMN "scheduled_note" text;--> statement-breakpoint
ALTER TABLE "content_revisions" ADD COLUMN "scheduled_with" jsonb;--> statement-breakpoint
ALTER TABLE "content_revisions" ADD CONSTRAINT "content_revisions_scheduled_by_users_id_fk" FOREIGN KEY ("scheduled_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action NOT VALID;
-- NOT VALID: the column is new and NULL in every row, so there is nothing old to check; new rows are checked.
