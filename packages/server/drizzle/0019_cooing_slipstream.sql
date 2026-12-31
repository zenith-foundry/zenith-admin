DROP INDEX "report_resource_acls_resource_idx";--> statement-breakpoint
DROP INDEX "report_resource_acls_subject_idx";--> statement-breakpoint
ALTER TABLE "report_folders" ADD COLUMN "ancestor_ids" integer[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
WITH RECURSIVE folder_tree AS (
  SELECT "id", "parent_id", ARRAY[]::integer[] AS "ancestor_ids"
  FROM "report_folders"
  WHERE "parent_id" IS NULL
  UNION ALL
  SELECT child."id", child."parent_id", folder_tree."ancestor_ids" || folder_tree."id"
  FROM "report_folders" child
  JOIN folder_tree ON child."parent_id" = folder_tree."id"
)
UPDATE "report_folders" AS target
SET "ancestor_ids" = folder_tree."ancestor_ids"
FROM folder_tree
WHERE target."id" = folder_tree."id" AND target."ancestor_ids" <> folder_tree."ancestor_ids";--> statement-breakpoint
CREATE INDEX "async_tasks_tenant_created_idx" ON "async_tasks" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "async_tasks_tenant_creator_idx" ON "async_tasks" USING btree ("tenant_id","created_by","id");--> statement-breakpoint
CREATE INDEX "channel_messages_channel_sent_idx" ON "channel_messages" USING btree ("channel_id","id") WHERE "channel_messages"."status" = 'sent';--> statement-breakpoint
CREATE INDEX "monitor_alert_events_tenant_triggered_idx" ON "monitor_alert_events" USING btree ("tenant_id","triggered_at");--> statement-breakpoint
CREATE INDEX "monitor_alert_events_firing_idx" ON "monitor_alert_events" USING btree ("tenant_id","triggered_at") WHERE "monitor_alert_events"."status" = 'firing';--> statement-breakpoint
CREATE INDEX "report_folders_ancestor_ids_idx" ON "report_folders" USING gin ("ancestor_ids") WHERE "report_folders"."ancestor_ids" <> '{}'::integer[];--> statement-breakpoint
CREATE INDEX "report_asset_usage_logs_tenant_time_idx" ON "report_asset_usage_logs" USING btree ("tenant_id","occurred_at");--> statement-breakpoint
CREATE INDEX "report_resource_acls_resource_idx" ON "report_resource_acls" USING btree ("tenant_id","resource_type","resource_id","inherit_from_folder");--> statement-breakpoint
CREATE INDEX "report_resource_acls_subject_idx" ON "report_resource_acls" USING btree ("tenant_id","resource_type","subject_type","subject_id","inherit_from_folder","resource_id");