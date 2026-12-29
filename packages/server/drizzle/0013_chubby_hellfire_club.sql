CREATE TYPE "public"."miniprogram_content_check_result" AS ENUM('pending', 'pass', 'review', 'risky', 'failed');--> statement-breakpoint
CREATE TYPE "public"."miniprogram_content_check_target" AS ENUM('text', 'image', 'audio', 'video');--> statement-breakpoint
CREATE TYPE "public"."miniprogram_kf_session_status" AS ENUM('open', 'closed');--> statement-breakpoint
CREATE TYPE "public"."miniprogram_message_direction" AS ENUM('in', 'out');--> statement-breakpoint
CREATE TYPE "public"."miniprogram_message_status" AS ENUM('received', 'sent', 'failed');--> statement-breakpoint
CREATE TYPE "public"."miniprogram_message_type" AS ENUM('text', 'image', 'event');--> statement-breakpoint
CREATE TABLE "miniprogram_content_checks" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "miniprogram_content_checks_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"account_id" integer NOT NULL,
	"openid" varchar(64) NOT NULL,
	"scene" integer DEFAULT 1 NOT NULL,
	"target_type" "miniprogram_content_check_target" NOT NULL,
	"content" text,
	"media_url" text,
	"result" "miniprogram_content_check_result" NOT NULL,
	"label" integer,
	"trace_id" varchar(128),
	"err_msg" varchar(500),
	"callback_at" timestamp with time zone,
	"tenant_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "miniprogram_content_checks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "miniprogram_kf_sessions" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "miniprogram_kf_sessions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"account_id" integer NOT NULL,
	"openid" varchar(64) NOT NULL,
	"status" "miniprogram_kf_session_status" DEFAULT 'open' NOT NULL,
	"unread_count" integer DEFAULT 0 NOT NULL,
	"last_message_at" timestamp with time zone,
	"tenant_id" integer,
	"created_by" integer,
	"updated_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "miniprogram_kf_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "miniprogram_messages" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "miniprogram_messages_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"account_id" integer NOT NULL,
	"session_id" integer NOT NULL,
	"openid" varchar(64) NOT NULL,
	"direction" "miniprogram_message_direction" NOT NULL,
	"msg_type" "miniprogram_message_type" NOT NULL,
	"content" text,
	"status" "miniprogram_message_status" NOT NULL,
	"err_msg" varchar(500),
	"tenant_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "miniprogram_messages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "miniprogram_content_checks" ADD CONSTRAINT "miniprogram_content_checks_account_id_miniprogram_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."miniprogram_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_content_checks" ADD CONSTRAINT "miniprogram_content_checks_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_kf_sessions" ADD CONSTRAINT "miniprogram_kf_sessions_account_id_miniprogram_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."miniprogram_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_kf_sessions" ADD CONSTRAINT "miniprogram_kf_sessions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_kf_sessions" ADD CONSTRAINT "miniprogram_kf_sessions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_kf_sessions" ADD CONSTRAINT "miniprogram_kf_sessions_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_messages" ADD CONSTRAINT "miniprogram_messages_account_id_miniprogram_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."miniprogram_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_messages" ADD CONSTRAINT "miniprogram_messages_session_id_miniprogram_kf_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."miniprogram_kf_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miniprogram_messages" ADD CONSTRAINT "miniprogram_messages_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "miniprogram_content_checks_account_idx" ON "miniprogram_content_checks" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "miniprogram_content_checks_trace_idx" ON "miniprogram_content_checks" USING btree ("trace_id");--> statement-breakpoint
CREATE INDEX "miniprogram_content_checks_tenant_idx" ON "miniprogram_content_checks" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "miniprogram_kf_sessions_account_openid_uq" ON "miniprogram_kf_sessions" USING btree ("account_id","openid");--> statement-breakpoint
CREATE INDEX "miniprogram_kf_sessions_account_idx" ON "miniprogram_kf_sessions" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "miniprogram_kf_sessions_tenant_idx" ON "miniprogram_kf_sessions" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "miniprogram_messages_session_idx" ON "miniprogram_messages" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "miniprogram_messages_account_idx" ON "miniprogram_messages" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "miniprogram_messages_tenant_idx" ON "miniprogram_messages" USING btree ("tenant_id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "miniprogram_content_checks" AS PERMISSIVE FOR ALL TO "zenith_app", "zenith_readonly" USING (app_security.is_exempt() OR "miniprogram_content_checks"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "miniprogram_content_checks"."tenant_id" IS NULL)) WITH CHECK (app_security.is_exempt() OR "miniprogram_content_checks"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "miniprogram_content_checks"."tenant_id" IS NULL));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "miniprogram_kf_sessions" AS PERMISSIVE FOR ALL TO "zenith_app", "zenith_readonly" USING (app_security.is_exempt() OR "miniprogram_kf_sessions"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "miniprogram_kf_sessions"."tenant_id" IS NULL)) WITH CHECK (app_security.is_exempt() OR "miniprogram_kf_sessions"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "miniprogram_kf_sessions"."tenant_id" IS NULL));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "miniprogram_messages" AS PERMISSIVE FOR ALL TO "zenith_app", "zenith_readonly" USING (app_security.is_exempt() OR "miniprogram_messages"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "miniprogram_messages"."tenant_id" IS NULL)) WITH CHECK (app_security.is_exempt() OR "miniprogram_messages"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "miniprogram_messages"."tenant_id" IS NULL));
--> statement-breakpoint
ALTER TABLE "public"."miniprogram_content_checks" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."miniprogram_kf_sessions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."miniprogram_messages" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
