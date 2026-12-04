SET lock_timeout = '5s';--> statement-breakpoint
SET statement_timeout = '60s';--> statement-breakpoint
-- Search fields for the site's own pages (ticket #157).
CREATE TABLE "site_pages" (
	"page" text PRIMARY KEY NOT NULL,
	"search_title" text,
	"search_description" text,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "site_pages_page" CHECK ("site_pages"."page" in ('home', 'paths', 'labs', 'pricing'))
);
--> statement-breakpoint
ALTER TABLE "site_pages" ADD CONSTRAINT "site_pages_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
