SET lock_timeout = '5s';--> statement-breakpoint
SET statement_timeout = '60s';--> statement-breakpoint
-- When a Restore discarded unpublished changes (ticket #149).
ALTER TABLE "content_revisions" ADD COLUMN "discarded_at" timestamp with time zone;