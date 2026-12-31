ALTER TABLE "app_builder_apps" ADD COLUMN "draft_delivery" jsonb;--> statement-breakpoint
ALTER TABLE "app_builder_releases" ADD COLUMN "delivery" jsonb;