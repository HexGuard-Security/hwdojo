SET lock_timeout = '5s';--> statement-breakpoint
SET statement_timeout = '60s';--> statement-breakpoint
-- Which site a contact message came through: hwdojo (the contact form) or hw101 (Invite HW101, ADR 0009). Expand-only.
ALTER TABLE "contact_messages" ADD COLUMN "site" text DEFAULT 'hwdojo' NOT NULL;
