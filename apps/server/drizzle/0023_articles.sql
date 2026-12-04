SET lock_timeout = '5s';--> statement-breakpoint
SET statement_timeout = '60s';--> statement-breakpoint
-- Articles (ticket #155): a third kind of content item, and the byline name Editors and Admins set.
ALTER TABLE "users" ADD COLUMN "author_name" text;--> statement-breakpoint
-- The kind check widens to include 'article'. NOT VALID: every existing row is a Path or Lesson,
-- which the old check already guaranteed; new and changed rows are checked.
-- squawk-ignore ban-drop-constraint
ALTER TABLE "content_items" DROP CONSTRAINT "content_items_kind";--> statement-breakpoint
ALTER TABLE "content_items" ADD CONSTRAINT "content_items_kind" CHECK ("content_items"."kind" in ('path', 'lesson', 'article')) NOT VALID;
