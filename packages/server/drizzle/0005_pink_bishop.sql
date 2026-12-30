CREATE TABLE "app_builder_apps" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "app_builder_apps_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"tenant_id" integer,
	"key" varchar(32) NOT NULL,
	"name" varchar(100) NOT NULL,
	"draft" jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"active_version" integer,
	"created_by" integer,
	"updated_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_builder_apps_tenant_key_unique" UNIQUE NULLS NOT DISTINCT("tenant_id","key")
);
--> statement-breakpoint
ALTER TABLE "app_builder_apps" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app_builder_model_tables" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "app_builder_model_tables_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"tenant_id" integer,
	"app_id" integer NOT NULL,
	"model_key" varchar(32) NOT NULL,
	"table_name" varchar(63) NOT NULL,
	"model" jsonb NOT NULL,
	"release_version" integer NOT NULL,
	"created_by" integer,
	"updated_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_builder_model_tables_app_model_unique" UNIQUE("app_id","model_key"),
	CONSTRAINT "app_builder_model_tables_table_name_unique" UNIQUE("table_name")
);
--> statement-breakpoint
ALTER TABLE "app_builder_model_tables" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app_builder_releases" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "app_builder_releases_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"tenant_id" integer,
	"app_id" integer NOT NULL,
	"version" integer NOT NULL,
	"revision" integer NOT NULL,
	"definition" jsonb NOT NULL,
	"manifest" jsonb NOT NULL,
	"checksum" varchar(64) NOT NULL,
	"created_by" integer,
	"updated_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_builder_releases_app_version_unique" UNIQUE("app_id","version")
);
--> statement-breakpoint
ALTER TABLE "app_builder_releases" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app_builder_audit" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "app_builder_audit_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"tenant_id" integer,
	"app_id" integer NOT NULL,
	"model" varchar(32),
	"record_id" integer,
	"event" varchar(48) NOT NULL,
	"actor_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app_builder_audit" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app_builder_changes" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "app_builder_changes_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"tenant_id" integer,
	"app_id" integer NOT NULL,
	"model" varchar(32) NOT NULL,
	"record_id" integer NOT NULL,
	"action" varchar(32) NOT NULL,
	"release_version" integer NOT NULL,
	"record_revision" integer NOT NULL,
	"values" jsonb NOT NULL,
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"requested_by" integer NOT NULL,
	"decided_by" integer,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app_builder_changes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "app_builder_apps" ADD CONSTRAINT "app_builder_apps_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_builder_apps" ADD CONSTRAINT "app_builder_apps_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_builder_apps" ADD CONSTRAINT "app_builder_apps_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_builder_model_tables" ADD CONSTRAINT "app_builder_model_tables_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_builder_model_tables" ADD CONSTRAINT "app_builder_model_tables_app_id_app_builder_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."app_builder_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_builder_model_tables" ADD CONSTRAINT "app_builder_model_tables_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_builder_model_tables" ADD CONSTRAINT "app_builder_model_tables_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_builder_releases" ADD CONSTRAINT "app_builder_releases_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_builder_releases" ADD CONSTRAINT "app_builder_releases_app_id_app_builder_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."app_builder_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_builder_releases" ADD CONSTRAINT "app_builder_releases_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_builder_releases" ADD CONSTRAINT "app_builder_releases_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_builder_audit" ADD CONSTRAINT "app_builder_audit_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_builder_audit" ADD CONSTRAINT "app_builder_audit_app_id_app_builder_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."app_builder_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_builder_changes" ADD CONSTRAINT "app_builder_changes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_builder_changes" ADD CONSTRAINT "app_builder_changes_app_id_app_builder_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."app_builder_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "app_builder_apps_tenant_idx" ON "app_builder_apps" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "app_builder_model_tables_tenant_idx" ON "app_builder_model_tables" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "app_builder_releases_tenant_app_idx" ON "app_builder_releases" USING btree ("tenant_id","app_id");--> statement-breakpoint
CREATE INDEX "app_builder_audit_tenant_app_idx" ON "app_builder_audit" USING btree ("tenant_id","app_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "app_builder_changes_pending_record_uq" ON "app_builder_changes" USING btree ("app_id","model","record_id") WHERE "app_builder_changes"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "app_builder_changes_tenant_app_idx" ON "app_builder_changes" USING btree ("tenant_id","app_id","model","id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "app_builder_apps" AS PERMISSIVE FOR ALL TO "zenith_app", "zenith_readonly" USING (app_security.is_exempt() OR "app_builder_apps"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "app_builder_apps"."tenant_id" IS NULL)) WITH CHECK (app_security.is_exempt() OR "app_builder_apps"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "app_builder_apps"."tenant_id" IS NULL));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "app_builder_model_tables" AS PERMISSIVE FOR ALL TO "zenith_app", "zenith_readonly" USING (app_security.is_exempt() OR "app_builder_model_tables"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "app_builder_model_tables"."tenant_id" IS NULL)) WITH CHECK (app_security.is_exempt() OR "app_builder_model_tables"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "app_builder_model_tables"."tenant_id" IS NULL));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "app_builder_releases" AS PERMISSIVE FOR ALL TO "zenith_app", "zenith_readonly" USING (app_security.is_exempt() OR "app_builder_releases"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "app_builder_releases"."tenant_id" IS NULL)) WITH CHECK (app_security.is_exempt() OR "app_builder_releases"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "app_builder_releases"."tenant_id" IS NULL));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "app_builder_audit" AS PERMISSIVE FOR ALL TO "zenith_app", "zenith_readonly" USING (app_security.is_exempt() OR "app_builder_audit"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "app_builder_audit"."tenant_id" IS NULL)) WITH CHECK (app_security.is_exempt() OR "app_builder_audit"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "app_builder_audit"."tenant_id" IS NULL));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "app_builder_changes" AS PERMISSIVE FOR ALL TO "zenith_app", "zenith_readonly" USING (app_security.is_exempt() OR "app_builder_changes"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "app_builder_changes"."tenant_id" IS NULL)) WITH CHECK (app_security.is_exempt() OR "app_builder_changes"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "app_builder_changes"."tenant_id" IS NULL));
--> statement-breakpoint
ALTER TABLE "public"."app_builder_apps" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."app_builder_model_tables" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."app_builder_releases" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."app_builder_audit" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."app_builder_changes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
