CREATE TABLE "app_builder_publication_inputs" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "app_builder_publication_inputs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"tenant_id" integer,
	"app_id" integer NOT NULL,
	"task_id" integer NOT NULL,
	"input" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_builder_publication_inputs_task_unique" UNIQUE("task_id")
);
--> statement-breakpoint
ALTER TABLE "app_builder_publication_inputs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "app_builder_releases" ADD COLUMN "publication_task_id" integer;--> statement-breakpoint
ALTER TABLE "app_builder_publication_inputs" ADD CONSTRAINT "app_builder_publication_inputs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_builder_publication_inputs" ADD CONSTRAINT "app_builder_publication_inputs_app_id_app_builder_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."app_builder_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_builder_publication_inputs" ADD CONSTRAINT "app_builder_publication_inputs_task_id_async_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."async_tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_builder_releases" ADD CONSTRAINT "app_builder_releases_publication_task_unique" UNIQUE("publication_task_id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "app_builder_publication_inputs" AS PERMISSIVE FOR ALL TO "zenith_app", "zenith_readonly" USING (app_security.is_exempt() OR "app_builder_publication_inputs"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "app_builder_publication_inputs"."tenant_id" IS NULL)) WITH CHECK (app_security.is_exempt() OR "app_builder_publication_inputs"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "app_builder_publication_inputs"."tenant_id" IS NULL));
--> statement-breakpoint
ALTER TABLE "public"."app_builder_publication_inputs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
