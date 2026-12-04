SET lock_timeout = '5s';--> statement-breakpoint
SET statement_timeout = '60s';--> statement-breakpoint
-- Labs in the admin (ticket #152): Lab text becomes a content item. NOT VALID: every existing row
-- is a Path, Lesson, Article or term, which the old check already guaranteed; new rows are checked.
-- squawk-ignore ban-drop-constraint
ALTER TABLE "content_items" DROP CONSTRAINT "content_items_kind";--> statement-breakpoint
ALTER TABLE "content_items" ADD CONSTRAINT "content_items_kind" CHECK ("content_items"."kind" in ('path', 'lesson', 'article', 'term', 'lab')) NOT VALID;
