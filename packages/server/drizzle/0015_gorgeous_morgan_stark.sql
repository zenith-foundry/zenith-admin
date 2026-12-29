ALTER TYPE "public"."notification_channel" ADD VALUE 'miniprogram';--> statement-breakpoint
CREATE TABLE "miniprogram_notify_bindings" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "miniprogram_notify_bindings_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"account_id" integer NOT NULL,
	"event_key" varchar(128) NOT NULL,
	"template_id" varchar(128) NOT NULL,
	"page" varchar(256),
	"miniprogram_state" varchar(16) DEFAULT 'formal' NOT NULL,
	"data_mapping" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" "status" DEFAULT 'enabled' NOT NULL,
	"remark" varchar(256),
	"tenant_id" integer,
	"created_by" integer,
	"updated_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "miniprogram_notify_bindings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "miniprogram_privacy_guides" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "miniprogram_privacy_guides_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"account_id" integer NOT NULL,
	"version" integer NOT NULL,
	"title" varchar(128) NOT NULL,
	"content" text NOT NULL,
	"collected_items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"contact_info" varchar(256),
	"published" boolean DEFAULT false NOT NULL,
	"published_at" timestamp with time zone,
	"tenant_id" integer,
	"created_by" integer,
	"updated_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "miniprogram_privacy_guides" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "miniprogram_stats_snapshots" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "miniprogram_stats_snapshots_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"account_id" integer NOT NULL,
	"start_date" varchar(8) NOT NULL,
	"end_date" varchar(8) NOT NULL,
	"summary" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"retention" jsonb DEFAULT '{"newUser":[],"activeUser":[]}'::jsonb NOT NULL,
	"pages" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"tenant_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "miniprogram_stats_snapshots" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "miniprogram_notify_bindings" ADD CONSTRAINT "miniprogram_notify_bindings_account_id_miniprogram_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."miniprogram_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_notify_bindings" ADD CONSTRAINT "miniprogram_notify_bindings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_notify_bindings" ADD CONSTRAINT "miniprogram_notify_bindings_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_notify_bindings" ADD CONSTRAINT "miniprogram_notify_bindings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_privacy_guides" ADD CONSTRAINT "miniprogram_privacy_guides_account_id_miniprogram_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."miniprogram_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_privacy_guides" ADD CONSTRAINT "miniprogram_privacy_guides_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_privacy_guides" ADD CONSTRAINT "miniprogram_privacy_guides_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_privacy_guides" ADD CONSTRAINT "miniprogram_privacy_guides_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_stats_snapshots" ADD CONSTRAINT "miniprogram_stats_snapshots_account_id_miniprogram_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."miniprogram_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_stats_snapshots" ADD CONSTRAINT "miniprogram_stats_snapshots_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "miniprogram_notify_bindings_tenant_event_uq" ON "miniprogram_notify_bindings" USING btree (coalesce("tenant_id", 0),"event_key");--> statement-breakpoint
CREATE INDEX "miniprogram_notify_bindings_account_idx" ON "miniprogram_notify_bindings" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "miniprogram_notify_bindings_tenant_idx" ON "miniprogram_notify_bindings" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "miniprogram_privacy_guides_account_version_uq" ON "miniprogram_privacy_guides" USING btree ("account_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "miniprogram_privacy_guides_account_published_uq" ON "miniprogram_privacy_guides" USING btree ("account_id") WHERE "miniprogram_privacy_guides"."published";--> statement-breakpoint
CREATE INDEX "miniprogram_privacy_guides_tenant_idx" ON "miniprogram_privacy_guides" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "miniprogram_stats_snapshots_account_idx" ON "miniprogram_stats_snapshots" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "miniprogram_stats_snapshots_tenant_idx" ON "miniprogram_stats_snapshots" USING btree ("tenant_id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "miniprogram_notify_bindings" AS PERMISSIVE FOR ALL TO "zenith_app", "zenith_readonly" USING (app_security.is_exempt() OR "miniprogram_notify_bindings"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "miniprogram_notify_bindings"."tenant_id" IS NULL)) WITH CHECK (app_security.is_exempt() OR "miniprogram_notify_bindings"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "miniprogram_notify_bindings"."tenant_id" IS NULL));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "miniprogram_privacy_guides" AS PERMISSIVE FOR ALL TO "zenith_app", "zenith_readonly" USING (app_security.is_exempt() OR "miniprogram_privacy_guides"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "miniprogram_privacy_guides"."tenant_id" IS NULL)) WITH CHECK (app_security.is_exempt() OR "miniprogram_privacy_guides"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "miniprogram_privacy_guides"."tenant_id" IS NULL));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "miniprogram_stats_snapshots" AS PERMISSIVE FOR ALL TO "zenith_app", "zenith_readonly" USING (app_security.is_exempt() OR "miniprogram_stats_snapshots"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "miniprogram_stats_snapshots"."tenant_id" IS NULL)) WITH CHECK (app_security.is_exempt() OR "miniprogram_stats_snapshots"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "miniprogram_stats_snapshots"."tenant_id" IS NULL));
--> statement-breakpoint
ALTER TABLE "public"."miniprogram_notify_bindings" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."miniprogram_privacy_guides" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."miniprogram_stats_snapshots" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
