CREATE TABLE "app_builder_recovery_rows" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "app_builder_recovery_rows_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"tenant_id" integer,
	"app_id" integer NOT NULL,
	"version" integer NOT NULL,
	"model_key" varchar(32) NOT NULL,
	"record_id" integer NOT NULL,
	"snapshot" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_builder_recovery_row_unique" UNIQUE("app_id","version","model_key","record_id")
);
--> statement-breakpoint
ALTER TABLE "app_builder_recovery_rows" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "app_builder_releases" ADD COLUMN "recovery" jsonb;--> statement-breakpoint
ALTER TABLE "app_builder_releases" ADD COLUMN "restored_from" integer;--> statement-breakpoint
ALTER TABLE "app_builder_recovery_rows" ADD CONSTRAINT "app_builder_recovery_rows_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_builder_recovery_rows" ADD CONSTRAINT "app_builder_recovery_rows_app_id_app_builder_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."app_builder_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "app_builder_recovery_rows" AS PERMISSIVE FOR ALL TO "zenith_app", "zenith_readonly" USING (app_security.is_exempt() OR "app_builder_recovery_rows"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "app_builder_recovery_rows"."tenant_id" IS NULL)) WITH CHECK (app_security.is_exempt() OR "app_builder_recovery_rows"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "app_builder_recovery_rows"."tenant_id" IS NULL));
--> statement-breakpoint
ALTER TABLE "public"."app_builder_recovery_rows" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "public"."app_builder_recovery_rows" FROM "zenith_app", "zenith_readonly", PUBLIC;--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE "public"."app_builder_recovery_rows" TO "zenith_app_builder_publisher";--> statement-breakpoint
GRANT USAGE ON SEQUENCE "public"."app_builder_recovery_rows_id_seq" TO "zenith_app_builder_publisher";
