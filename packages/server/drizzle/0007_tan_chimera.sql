ALTER TABLE "app_builder_releases" ADD COLUMN "migration" jsonb;--> statement-breakpoint
ALTER TABLE "app_builder_changes" ADD COLUMN "workflow_definition_id" integer;--> statement-breakpoint
ALTER TABLE "app_builder_changes" ADD COLUMN "workflow_instance_id" integer;--> statement-breakpoint
CREATE UNIQUE INDEX "app_builder_changes_workflow_instance_uq" ON "app_builder_changes" USING btree ("workflow_instance_id");