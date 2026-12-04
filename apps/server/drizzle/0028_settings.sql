SET lock_timeout = '5s';--> statement-breakpoint
SET statement_timeout = '60s';--> statement-breakpoint
-- Settings (ticket #164): Pass prices and checkout open/closed become a content item, published by
-- content Releases like a page. NOT VALID: every existing row already passes the old, narrower check.
-- squawk-ignore ban-drop-constraint
ALTER TABLE "content_items" DROP CONSTRAINT "content_items_kind";--> statement-breakpoint
ALTER TABLE "content_items" ADD CONSTRAINT "content_items_kind" CHECK ("content_items"."kind" in ('path', 'lesson', 'article', 'term', 'lab', 'setting')) NOT VALID;
