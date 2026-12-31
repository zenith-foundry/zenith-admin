CREATE TABLE "async_task_configuration_snapshots" (
	"task_id" integer PRIMARY KEY NOT NULL,
	"snapshot" jsonb NOT NULL,
	"tenant_id" integer
);
--> statement-breakpoint
ALTER TABLE "async_task_configuration_snapshots" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP INDEX "async_task_items_task_idx";--> statement-breakpoint
ALTER TABLE "async_tasks" ADD COLUMN "import_entity" text GENERATED ALWAYS AS (case when task_type in ('data-import', 'data-import-preview') then payload ->> 'entity' end) STORED;--> statement-breakpoint
ALTER TABLE "async_task_configuration_snapshots" ADD CONSTRAINT "async_task_configuration_snapshots_task_id_async_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."async_tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "async_task_configuration_snapshots" ADD CONSTRAINT "async_task_configuration_snapshots_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "async_task_items_task_cursor_idx" ON "async_task_items" USING btree ("task_id","id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "async_task_configuration_snapshots" AS PERMISSIVE FOR ALL TO "zenith_app", "zenith_readonly" USING (app_security.is_exempt() OR "async_task_configuration_snapshots"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "async_task_configuration_snapshots"."tenant_id" IS NULL)) WITH CHECK (app_security.is_exempt() OR "async_task_configuration_snapshots"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "async_task_configuration_snapshots"."tenant_id" IS NULL));
--> statement-breakpoint
ALTER TABLE "public"."async_task_configuration_snapshots" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER tenant_consistency BEFORE INSERT OR UPDATE ON "public"."async_task_configuration_snapshots"
FOR EACH ROW EXECUTE FUNCTION app_security.enforce_child_tenant('async_tasks', 'id', 'task_id', 'int');
