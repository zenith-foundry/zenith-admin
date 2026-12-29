CREATE TYPE "public"."miniprogram_audit_status" AS ENUM('none', 'auditing', 'pass', 'reject', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."miniprogram_release_status" AS ENUM('unreleased', 'released', 'gray', 'rolled_back');--> statement-breakpoint
CREATE TABLE "miniprogram_testers" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "miniprogram_testers_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"account_id" integer NOT NULL,
	"wechat_id" varchar(128) NOT NULL,
	"remark" varchar(256),
	"tenant_id" integer,
	"created_by" integer,
	"updated_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "miniprogram_testers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "miniprogram_versions" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "miniprogram_versions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"account_id" integer NOT NULL,
	"version" varchar(64) NOT NULL,
	"description" text,
	"audit_id" varchar(64),
	"audit_status" "miniprogram_audit_status" DEFAULT 'none' NOT NULL,
	"audit_reason" varchar(500),
	"release_status" "miniprogram_release_status" DEFAULT 'unreleased' NOT NULL,
	"gray_plan" jsonb,
	"submitted_at" timestamp with time zone,
	"audited_at" timestamp with time zone,
	"released_at" timestamp with time zone,
	"tenant_id" integer,
	"created_by" integer,
	"updated_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "miniprogram_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "miniprogram_testers" ADD CONSTRAINT "miniprogram_testers_account_id_miniprogram_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."miniprogram_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_testers" ADD CONSTRAINT "miniprogram_testers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_testers" ADD CONSTRAINT "miniprogram_testers_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_testers" ADD CONSTRAINT "miniprogram_testers_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_versions" ADD CONSTRAINT "miniprogram_versions_account_id_miniprogram_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."miniprogram_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_versions" ADD CONSTRAINT "miniprogram_versions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_versions" ADD CONSTRAINT "miniprogram_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_versions" ADD CONSTRAINT "miniprogram_versions_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "miniprogram_testers_account_wechat_uq" ON "miniprogram_testers" USING btree ("account_id","wechat_id");--> statement-breakpoint
CREATE INDEX "miniprogram_testers_account_idx" ON "miniprogram_testers" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "miniprogram_testers_tenant_idx" ON "miniprogram_testers" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "miniprogram_versions_account_version_uq" ON "miniprogram_versions" USING btree ("account_id","version");--> statement-breakpoint
CREATE INDEX "miniprogram_versions_account_idx" ON "miniprogram_versions" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "miniprogram_versions_tenant_idx" ON "miniprogram_versions" USING btree ("tenant_id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "miniprogram_testers" AS PERMISSIVE FOR ALL TO "zenith_app", "zenith_readonly" USING (app_security.is_exempt() OR "miniprogram_testers"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "miniprogram_testers"."tenant_id" IS NULL)) WITH CHECK (app_security.is_exempt() OR "miniprogram_testers"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "miniprogram_testers"."tenant_id" IS NULL));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "miniprogram_versions" AS PERMISSIVE FOR ALL TO "zenith_app", "zenith_readonly" USING (app_security.is_exempt() OR "miniprogram_versions"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "miniprogram_versions"."tenant_id" IS NULL)) WITH CHECK (app_security.is_exempt() OR "miniprogram_versions"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "miniprogram_versions"."tenant_id" IS NULL));
--> statement-breakpoint
ALTER TABLE "public"."miniprogram_testers" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."miniprogram_versions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
