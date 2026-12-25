SET lock_timeout = '5s';--> statement-breakpoint
SET statement_timeout = '60s';--> statement-breakpoint
-- What an agent token opens: authoring (every token so far) or the metrics totals. A column with a constant default.
ALTER TABLE "agent_tokens" ADD COLUMN "scope" text DEFAULT 'authoring' NOT NULL;
