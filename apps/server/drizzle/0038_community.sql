SET lock_timeout = '5s';--> statement-breakpoint
SET statement_timeout = '60s';--> statement-breakpoint
-- hw101.me (plan 3b): notification settings, emails sent, images in posts, village badges. New tables, and two columns with constant defaults.
CREATE TABLE "community_badges" (
	"user_id" text NOT NULL,
	"village" text NOT NULL,
	"kind" text NOT NULL,
	"awarded_by" text,
	"awarded_at" timestamp with time zone NOT NULL,
	CONSTRAINT "community_badges_user_id_village_kind_pk" PRIMARY KEY("user_id","village","kind")
);
--> statement-breakpoint
CREATE TABLE "forum_digests" (
	"user_id" text NOT NULL,
	"week" date NOT NULL,
	"sent_at" timestamp with time zone NOT NULL,
	CONSTRAINT "forum_digests_user_id_week_pk" PRIMARY KEY("user_id","week")
);
--> statement-breakpoint
CREATE TABLE "forum_images" (
	"id" text PRIMARY KEY NOT NULL,
	"uploader_id" text NOT NULL,
	"post_id" bigint,
	"bytes" "bytea" NOT NULL,
	"width" bigint NOT NULL,
	"height" bigint NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "forum_notices" (
	"user_id" text NOT NULL,
	"thread_id" bigint NOT NULL,
	"sent_at" timestamp with time zone NOT NULL,
	CONSTRAINT "forum_notices_user_id_thread_id_pk" PRIMARY KEY("user_id","thread_id")
);
--> statement-breakpoint
ALTER TABLE "community_members" ADD COLUMN "notify_replies" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "community_members" ADD COLUMN "digest" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "community_badges" ADD CONSTRAINT "community_badges_user_id_community_members_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."community_members"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "community_badges" ADD CONSTRAINT "community_badges_awarded_by_users_id_fk" FOREIGN KEY ("awarded_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forum_digests" ADD CONSTRAINT "forum_digests_user_id_community_members_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."community_members"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forum_images" ADD CONSTRAINT "forum_images_uploader_id_users_id_fk" FOREIGN KEY ("uploader_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forum_images" ADD CONSTRAINT "forum_images_post_id_forum_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."forum_posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forum_notices" ADD CONSTRAINT "forum_notices_user_id_community_members_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."community_members"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forum_notices" ADD CONSTRAINT "forum_notices_thread_id_forum_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."forum_threads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "forum_images_post_idx" ON "forum_images" USING btree ("post_id");--> statement-breakpoint
CREATE INDEX "forum_images_uploader_idx" ON "forum_images" USING btree ("uploader_id","created_at");--> statement-breakpoint
CREATE INDEX "forum_notices_thread_idx" ON "forum_notices" USING btree ("thread_id");