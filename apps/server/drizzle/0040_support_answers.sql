SET lock_timeout = '5s';--> statement-breakpoint
SET statement_timeout = '60s';--> statement-breakpoint
-- Answers to Support replies that came in by email. Existing rows are all ours: a constant default and two empty columns.
ALTER TABLE "support_replies" ADD COLUMN "inbound" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "support_replies" ADD COLUMN "sender" text;--> statement-breakpoint
ALTER TABLE "support_replies" ADD COLUMN "provider_id" text;
