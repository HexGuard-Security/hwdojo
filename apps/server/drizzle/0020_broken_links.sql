SET lock_timeout = '5s';--> statement-breakpoint
SET statement_timeout = '60s';--> statement-breakpoint
-- External links that failed the weekly check (ticket #159).
CREATE TABLE "broken_links" (
	"item_id" bigint NOT NULL,
	"url" text NOT NULL,
	"error" text NOT NULL,
	"first_seen" timestamp with time zone NOT NULL,
	"last_seen" timestamp with time zone NOT NULL,
	CONSTRAINT "broken_links_item_id_url_pk" PRIMARY KEY("item_id","url")
);
--> statement-breakpoint
ALTER TABLE "broken_links" ADD CONSTRAINT "broken_links_item_id_content_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."content_items"("id") ON DELETE cascade ON UPDATE no action;
