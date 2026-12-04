SET lock_timeout = '5s';--> statement-breakpoint
SET statement_timeout = '60s';--> statement-breakpoint
-- Search Console (ticket #160): imported search analytics and the last URL inspection per page.
CREATE TABLE "search_analytics" (
	"day" date NOT NULL,
	"query" text NOT NULL,
	"page" text NOT NULL,
	"clicks" bigint NOT NULL,
	"impressions" bigint NOT NULL,
	"position" double precision NOT NULL,
	CONSTRAINT "search_analytics_day_query_page_pk" PRIMARY KEY("day","query","page")
);
--> statement-breakpoint
CREATE TABLE "url_inspections" (
	"url" text PRIMARY KEY NOT NULL,
	"result" jsonb NOT NULL,
	"inspected_at" timestamp with time zone NOT NULL
);
