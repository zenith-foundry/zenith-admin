CREATE TYPE "public"."miniprogram_encrypt_mode" AS ENUM('plaintext', 'compatible', 'safe');--> statement-breakpoint
CREATE TYPE "public"."miniprogram_qrcode_env" AS ENUM('release', 'trial', 'develop');--> statement-breakpoint
CREATE TYPE "public"."miniprogram_subscribe_send_status" AS ENUM('success', 'failed');--> statement-breakpoint
CREATE TYPE "public"."miniprogram_subscribe_template_type" AS ENUM('once', 'longterm');--> statement-breakpoint
CREATE TYPE "public"."miniprogram_user_status" AS ENUM('active', 'blacklisted');--> statement-breakpoint
CREATE TABLE "miniprogram_accounts" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "miniprogram_accounts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"name" varchar(100) NOT NULL,
	"app_id" varchar(64) NOT NULL,
	"app_secret" varchar(128) DEFAULT '' NOT NULL,
	"original_id" varchar(100),
	"category" varchar(100),
	"token" varchar(64) DEFAULT '' NOT NULL,
	"encoding_aes_key" varchar(64),
	"encrypt_mode" "miniprogram_encrypt_mode" DEFAULT 'plaintext' NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"auto_create_member" boolean DEFAULT false NOT NULL,
	"content_check_enabled" boolean DEFAULT false NOT NULL,
	"status" "status" DEFAULT 'enabled' NOT NULL,
	"remark" text,
	"tenant_id" integer,
	"created_by" integer,
	"updated_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "miniprogram_accounts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "miniprogram_qrcode_images" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "miniprogram_qrcode_images_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"qrcode_id" integer NOT NULL,
	"base64" text NOT NULL,
	"content_type" varchar(64) DEFAULT 'image/png' NOT NULL,
	"tenant_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "miniprogram_qrcode_images" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "miniprogram_qrcodes" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "miniprogram_qrcodes_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"account_id" integer NOT NULL,
	"name" varchar(100) NOT NULL,
	"scene" varchar(64) NOT NULL,
	"page" varchar(256),
	"env_version" "miniprogram_qrcode_env" DEFAULT 'release' NOT NULL,
	"width" integer DEFAULT 430 NOT NULL,
	"scan_count" integer DEFAULT 0 NOT NULL,
	"tenant_id" integer,
	"created_by" integer,
	"updated_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "miniprogram_qrcodes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "miniprogram_subscribe_consents" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "miniprogram_subscribe_consents_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"account_id" integer NOT NULL,
	"openid" varchar(64) NOT NULL,
	"template_id" varchar(128) NOT NULL,
	"remaining_count" integer DEFAULT 0 NOT NULL,
	"granted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone,
	"tenant_id" integer,
	"created_by" integer,
	"updated_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "miniprogram_subscribe_consents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "miniprogram_subscribe_sends" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "miniprogram_subscribe_sends_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"account_id" integer NOT NULL,
	"template_id" varchar(128) NOT NULL,
	"openid" varchar(64) NOT NULL,
	"page" varchar(256),
	"data" jsonb,
	"status" "miniprogram_subscribe_send_status" NOT NULL,
	"errcode" integer,
	"err_msg" varchar(500),
	"tenant_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "miniprogram_subscribe_sends" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "miniprogram_subscribe_templates" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "miniprogram_subscribe_templates_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"account_id" integer NOT NULL,
	"template_id" varchar(128) NOT NULL,
	"title" varchar(128) NOT NULL,
	"type" "miniprogram_subscribe_template_type" DEFAULT 'once' NOT NULL,
	"fields" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" "status" DEFAULT 'enabled' NOT NULL,
	"remark" varchar(256),
	"tenant_id" integer,
	"created_by" integer,
	"updated_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "miniprogram_subscribe_templates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "miniprogram_users" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "miniprogram_users_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"account_id" integer NOT NULL,
	"openid" varchar(64) NOT NULL,
	"unionid" varchar(64),
	"member_id" integer,
	"phone" varchar(32),
	"nickname" varchar(128),
	"avatar_url" varchar(512),
	"sex" smallint DEFAULT 0 NOT NULL,
	"city" varchar(64),
	"province" varchar(64),
	"country" varchar(64),
	"language" varchar(16),
	"status" "miniprogram_user_status" DEFAULT 'active' NOT NULL,
	"remark" varchar(256),
	"last_login_at" timestamp with time zone,
	"last_active_at" timestamp with time zone,
	"tenant_id" integer,
	"created_by" integer,
	"updated_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "miniprogram_users" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "miniprogram_accounts" ADD CONSTRAINT "miniprogram_accounts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_accounts" ADD CONSTRAINT "miniprogram_accounts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_accounts" ADD CONSTRAINT "miniprogram_accounts_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_qrcode_images" ADD CONSTRAINT "miniprogram_qrcode_images_qrcode_id_miniprogram_qrcodes_id_fk" FOREIGN KEY ("qrcode_id") REFERENCES "public"."miniprogram_qrcodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_qrcode_images" ADD CONSTRAINT "miniprogram_qrcode_images_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_qrcodes" ADD CONSTRAINT "miniprogram_qrcodes_account_id_miniprogram_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."miniprogram_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_qrcodes" ADD CONSTRAINT "miniprogram_qrcodes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_qrcodes" ADD CONSTRAINT "miniprogram_qrcodes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_qrcodes" ADD CONSTRAINT "miniprogram_qrcodes_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_subscribe_consents" ADD CONSTRAINT "miniprogram_subscribe_consents_account_id_miniprogram_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."miniprogram_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_subscribe_consents" ADD CONSTRAINT "miniprogram_subscribe_consents_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_subscribe_consents" ADD CONSTRAINT "miniprogram_subscribe_consents_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_subscribe_consents" ADD CONSTRAINT "miniprogram_subscribe_consents_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_subscribe_sends" ADD CONSTRAINT "miniprogram_subscribe_sends_account_id_miniprogram_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."miniprogram_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_subscribe_sends" ADD CONSTRAINT "miniprogram_subscribe_sends_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_subscribe_templates" ADD CONSTRAINT "miniprogram_subscribe_templates_account_id_miniprogram_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."miniprogram_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_subscribe_templates" ADD CONSTRAINT "miniprogram_subscribe_templates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_subscribe_templates" ADD CONSTRAINT "miniprogram_subscribe_templates_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_subscribe_templates" ADD CONSTRAINT "miniprogram_subscribe_templates_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_users" ADD CONSTRAINT "miniprogram_users_account_id_miniprogram_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."miniprogram_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_users" ADD CONSTRAINT "miniprogram_users_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_users" ADD CONSTRAINT "miniprogram_users_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_users" ADD CONSTRAINT "miniprogram_users_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_users" ADD CONSTRAINT "miniprogram_users_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "miniprogram_accounts_tenant_idx" ON "miniprogram_accounts" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "miniprogram_accounts_tenant_appid_uq" ON "miniprogram_accounts" USING btree (coalesce("tenant_id", 0),"app_id");--> statement-breakpoint
CREATE UNIQUE INDEX "miniprogram_accounts_tenant_default_uq" ON "miniprogram_accounts" USING btree (coalesce("tenant_id", 0)) WHERE "miniprogram_accounts"."is_default";--> statement-breakpoint
CREATE UNIQUE INDEX "miniprogram_qrcode_images_qrcode_uq" ON "miniprogram_qrcode_images" USING btree ("qrcode_id");--> statement-breakpoint
CREATE INDEX "miniprogram_qrcode_images_tenant_idx" ON "miniprogram_qrcode_images" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "miniprogram_qrcodes_account_scene_uq" ON "miniprogram_qrcodes" USING btree ("account_id","scene");--> statement-breakpoint
CREATE INDEX "miniprogram_qrcodes_account_idx" ON "miniprogram_qrcodes" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "miniprogram_qrcodes_tenant_idx" ON "miniprogram_qrcodes" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "miniprogram_subscribe_consents_account_openid_template_uq" ON "miniprogram_subscribe_consents" USING btree ("account_id","openid","template_id");--> statement-breakpoint
CREATE INDEX "miniprogram_subscribe_consents_tenant_idx" ON "miniprogram_subscribe_consents" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "miniprogram_subscribe_sends_account_idx" ON "miniprogram_subscribe_sends" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "miniprogram_subscribe_sends_tenant_idx" ON "miniprogram_subscribe_sends" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "miniprogram_subscribe_templates_account_template_uq" ON "miniprogram_subscribe_templates" USING btree ("account_id","template_id");--> statement-breakpoint
CREATE INDEX "miniprogram_subscribe_templates_account_idx" ON "miniprogram_subscribe_templates" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "miniprogram_subscribe_templates_tenant_idx" ON "miniprogram_subscribe_templates" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "miniprogram_users_account_openid_uq" ON "miniprogram_users" USING btree ("account_id","openid");--> statement-breakpoint
CREATE INDEX "miniprogram_users_account_idx" ON "miniprogram_users" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "miniprogram_users_member_idx" ON "miniprogram_users" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "miniprogram_users_unionid_idx" ON "miniprogram_users" USING btree ("unionid");--> statement-breakpoint
CREATE INDEX "miniprogram_users_tenant_idx" ON "miniprogram_users" USING btree ("tenant_id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "miniprogram_accounts" AS PERMISSIVE FOR ALL TO "zenith_app", "zenith_readonly" USING (app_security.is_exempt() OR "miniprogram_accounts"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "miniprogram_accounts"."tenant_id" IS NULL)) WITH CHECK (app_security.is_exempt() OR "miniprogram_accounts"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "miniprogram_accounts"."tenant_id" IS NULL));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "miniprogram_qrcode_images" AS PERMISSIVE FOR ALL TO "zenith_app", "zenith_readonly" USING (app_security.is_exempt() OR "miniprogram_qrcode_images"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "miniprogram_qrcode_images"."tenant_id" IS NULL)) WITH CHECK (app_security.is_exempt() OR "miniprogram_qrcode_images"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "miniprogram_qrcode_images"."tenant_id" IS NULL));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "miniprogram_qrcodes" AS PERMISSIVE FOR ALL TO "zenith_app", "zenith_readonly" USING (app_security.is_exempt() OR "miniprogram_qrcodes"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "miniprogram_qrcodes"."tenant_id" IS NULL)) WITH CHECK (app_security.is_exempt() OR "miniprogram_qrcodes"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "miniprogram_qrcodes"."tenant_id" IS NULL));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "miniprogram_subscribe_consents" AS PERMISSIVE FOR ALL TO "zenith_app", "zenith_readonly" USING (app_security.is_exempt() OR "miniprogram_subscribe_consents"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "miniprogram_subscribe_consents"."tenant_id" IS NULL)) WITH CHECK (app_security.is_exempt() OR "miniprogram_subscribe_consents"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "miniprogram_subscribe_consents"."tenant_id" IS NULL));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "miniprogram_subscribe_sends" AS PERMISSIVE FOR ALL TO "zenith_app", "zenith_readonly" USING (app_security.is_exempt() OR "miniprogram_subscribe_sends"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "miniprogram_subscribe_sends"."tenant_id" IS NULL)) WITH CHECK (app_security.is_exempt() OR "miniprogram_subscribe_sends"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "miniprogram_subscribe_sends"."tenant_id" IS NULL));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "miniprogram_subscribe_templates" AS PERMISSIVE FOR ALL TO "zenith_app", "zenith_readonly" USING (app_security.is_exempt() OR "miniprogram_subscribe_templates"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "miniprogram_subscribe_templates"."tenant_id" IS NULL)) WITH CHECK (app_security.is_exempt() OR "miniprogram_subscribe_templates"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "miniprogram_subscribe_templates"."tenant_id" IS NULL));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "miniprogram_users" AS PERMISSIVE FOR ALL TO "zenith_app", "zenith_readonly" USING (app_security.is_exempt() OR "miniprogram_users"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "miniprogram_users"."tenant_id" IS NULL)) WITH CHECK (app_security.is_exempt() OR "miniprogram_users"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "miniprogram_users"."tenant_id" IS NULL));
--> statement-breakpoint
ALTER TABLE "public"."miniprogram_accounts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."miniprogram_qrcode_images" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."miniprogram_qrcodes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."miniprogram_subscribe_consents" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."miniprogram_subscribe_sends" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."miniprogram_subscribe_templates" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."miniprogram_users" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
