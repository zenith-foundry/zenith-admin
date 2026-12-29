CREATE TYPE "public"."billing_change_mode" AS ENUM('immediate', 'period_end');--> statement-breakpoint
CREATE TYPE "public"."billing_change_status" AS ENUM('pending', 'applied', 'canceled', 'failed');--> statement-breakpoint
CREATE TYPE "public"."billing_change_type" AS ENUM('upgrade', 'downgrade', 'quantity_change', 'interval_change', 'cancel', 'reactivate', 'extend', 'assign', 'comp');--> statement-breakpoint
CREATE TYPE "public"."billing_interval" AS ENUM('month', 'year');--> statement-breakpoint
CREATE TYPE "public"."billing_invoice_kind" AS ENUM('subscription', 'renewal', 'proration', 'overage', 'manual', 'credit_note');--> statement-breakpoint
CREATE TYPE "public"."billing_invoice_status" AS ENUM('draft', 'open', 'paid', 'void', 'uncollectible', 'refunded');--> statement-breakpoint
CREATE TYPE "public"."billing_payment_method" AS ENUM('online', 'offline', 'credit', 'comp');--> statement-breakpoint
CREATE TYPE "public"."billing_plan_version_status" AS ENUM('draft', 'published', 'retired');--> statement-breakpoint
CREATE TYPE "public"."billing_plan_visibility" AS ENUM('public', 'hidden');--> statement-breakpoint
CREATE TYPE "public"."billing_subscription_event_type" AS ENUM('created', 'activated', 'renewed', 'upgraded', 'downgraded', 'past_due', 'suspended', 'reactivated', 'canceled', 'expired', 'extended');--> statement-breakpoint
CREATE TYPE "public"."billing_subscription_source" AS ENUM('self_service', 'admin_assign', 'admin_comp');--> statement-breakpoint
CREATE TYPE "public"."billing_subscription_status" AS ENUM('trialing', 'active', 'past_due', 'suspended', 'expired', 'canceled');--> statement-breakpoint
CREATE TABLE "billing_accounts" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "billing_accounts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"tenant_id" integer NOT NULL,
	"currency" varchar(8) DEFAULT 'CNY' NOT NULL,
	"credit_balance" integer DEFAULT 0 NOT NULL,
	"trial_used" boolean DEFAULT false NOT NULL,
	"created_by" integer,
	"updated_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_accounts_tenant_unique" UNIQUE("tenant_id")
);
--> statement-breakpoint
ALTER TABLE "billing_accounts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "billing_credit_ledger" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "billing_credit_ledger_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"tenant_id" integer NOT NULL,
	"currency" varchar(8) DEFAULT 'CNY' NOT NULL,
	"amount" integer NOT NULL,
	"balance_after" integer NOT NULL,
	"type" varchar(32) NOT NULL,
	"ref_type" varchar(32),
	"ref_id" varchar(128),
	"remark" varchar(256),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "billing_credit_ledger" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "billing_invoice_items" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "billing_invoice_items_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"tenant_id" integer NOT NULL,
	"invoice_id" integer NOT NULL,
	"item_type" varchar(32) NOT NULL,
	"description" varchar(256) NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"unit_price" integer DEFAULT 0 NOT NULL,
	"amount" integer DEFAULT 0 NOT NULL,
	"period_start" timestamp with time zone,
	"period_end" timestamp with time zone,
	"metric" varchar(64),
	"metadata" jsonb
);
--> statement-breakpoint
ALTER TABLE "billing_invoice_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "billing_invoice_requests" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "billing_invoice_requests_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"tenant_id" integer NOT NULL,
	"invoice_id" integer NOT NULL,
	"type" varchar(32) DEFAULT 'company' NOT NULL,
	"title" varchar(200) NOT NULL,
	"tax_no" varchar(64),
	"email" varchar(128),
	"address" varchar(256),
	"phone" varchar(32),
	"bank_name" varchar(128),
	"bank_account" varchar(64),
	"status" varchar(32) DEFAULT 'pending' NOT NULL,
	"file_id" integer,
	"handled_by" integer,
	"handled_at" timestamp with time zone,
	"remark" varchar(256),
	"created_by" integer,
	"updated_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "billing_invoice_requests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "billing_invoices" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "billing_invoices_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"tenant_id" integer NOT NULL,
	"invoice_no" varchar(64) NOT NULL,
	"subscription_id" integer,
	"change_id" integer,
	"kind" "billing_invoice_kind" DEFAULT 'subscription' NOT NULL,
	"status" "billing_invoice_status" DEFAULT 'open' NOT NULL,
	"currency" varchar(8) DEFAULT 'CNY' NOT NULL,
	"subtotal" integer DEFAULT 0 NOT NULL,
	"discount_amount" integer DEFAULT 0 NOT NULL,
	"tax_amount" integer DEFAULT 0 NOT NULL,
	"total_amount" integer DEFAULT 0 NOT NULL,
	"amount_paid" integer DEFAULT 0 NOT NULL,
	"amount_due" integer DEFAULT 0 NOT NULL,
	"due_at" timestamp with time zone,
	"issued_at" timestamp with time zone,
	"paid_at" timestamp with time zone,
	"period_start" timestamp with time zone,
	"period_end" timestamp with time zone,
	"billing_reason" varchar(128),
	"billing_snapshot" jsonb,
	"paid_payment_no" varchar(64),
	"paid_method" "billing_payment_method",
	"parent_invoice_id" integer,
	"remark" varchar(256),
	"version" integer DEFAULT 0 NOT NULL,
	"created_by" integer,
	"updated_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_invoices_invoice_no_unique" UNIQUE("invoice_no")
);
--> statement-breakpoint
ALTER TABLE "billing_invoices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "billing_plan_prices" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "billing_plan_prices_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"plan_version_id" integer NOT NULL,
	"currency" varchar(8) DEFAULT 'CNY' NOT NULL,
	"interval" "billing_interval" DEFAULT 'month' NOT NULL,
	"amount" integer DEFAULT 0 NOT NULL,
	"included_seats" integer DEFAULT 20 NOT NULL,
	"seat_unit_amount" integer DEFAULT 0 NOT NULL,
	"status" "status" DEFAULT 'enabled' NOT NULL,
	"created_by" integer,
	"updated_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_plan_prices_version_currency_interval_unique" UNIQUE("plan_version_id","currency","interval")
);
--> statement-breakpoint
CREATE TABLE "billing_plan_version_features" (
	"plan_version_id" integer NOT NULL,
	"feature_key" varchar(50) NOT NULL,
	CONSTRAINT "billing_plan_version_features_plan_version_id_feature_key_pk" PRIMARY KEY("plan_version_id","feature_key")
);
--> statement-breakpoint
CREATE TABLE "billing_plan_versions" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "billing_plan_versions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"plan_id" integer NOT NULL,
	"version" integer NOT NULL,
	"status" "billing_plan_version_status" DEFAULT 'draft' NOT NULL,
	"trial_days" integer DEFAULT 14 NOT NULL,
	"quotas" jsonb,
	"published_at" timestamp with time zone,
	"retired_at" timestamp with time zone,
	"created_by" integer,
	"updated_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_plan_versions_plan_version_unique" UNIQUE("plan_id","version")
);
--> statement-breakpoint
CREATE TABLE "billing_plans" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "billing_plans_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"code" varchar(50) NOT NULL,
	"name" varchar(100) NOT NULL,
	"description" text,
	"tier" integer DEFAULT 0 NOT NULL,
	"visibility" "billing_plan_visibility" DEFAULT 'public' NOT NULL,
	"status" "status" DEFAULT 'enabled' NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"remark" varchar(500),
	"created_by" integer,
	"updated_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_plans_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "billing_profiles" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "billing_profiles_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"tenant_id" integer NOT NULL,
	"billing_email" varchar(128),
	"contact_name" varchar(64),
	"contact_phone" varchar(32),
	"invoice_title" varchar(200),
	"tax_no" varchar(64),
	"address" varchar(256),
	"phone" varchar(32),
	"bank_name" varchar(128),
	"bank_account" varchar(64),
	"remark" varchar(500),
	"created_by" integer,
	"updated_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_profiles_tenant_unique" UNIQUE("tenant_id")
);
--> statement-breakpoint
ALTER TABLE "billing_profiles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "billing_subscription_changes" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "billing_subscription_changes_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"tenant_id" integer NOT NULL,
	"subscription_id" integer NOT NULL,
	"type" "billing_change_type" NOT NULL,
	"from_plan_version_id" integer,
	"to_plan_version_id" integer,
	"from_price_id" integer,
	"to_price_id" integer,
	"from_seats" integer,
	"to_seats" integer,
	"from_interval" "billing_interval",
	"to_interval" "billing_interval",
	"effective_mode" "billing_change_mode" DEFAULT 'immediate' NOT NULL,
	"effective_at" timestamp with time zone NOT NULL,
	"status" "billing_change_status" DEFAULT 'pending' NOT NULL,
	"quote" jsonb,
	"invoice_id" integer,
	"applied_at" timestamp with time zone,
	"created_by" integer,
	"updated_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "billing_subscription_changes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "billing_subscriptions" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "billing_subscriptions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"tenant_id" integer NOT NULL,
	"plan_id" integer NOT NULL,
	"plan_version_id" integer NOT NULL,
	"price_id" integer NOT NULL,
	"status" "billing_subscription_status" DEFAULT 'trialing' NOT NULL,
	"seats" integer DEFAULT 1 NOT NULL,
	"currency" varchar(8) DEFAULT 'CNY' NOT NULL,
	"interval" "billing_interval" DEFAULT 'month' NOT NULL,
	"auto_renew" boolean DEFAULT true NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"trial_ends_at" timestamp with time zone,
	"current_period_start" timestamp with time zone,
	"current_period_end" timestamp with time zone,
	"grace_ends_at" timestamp with time zone,
	"cancel_at_period_end" boolean DEFAULT false NOT NULL,
	"ended_at" timestamp with time zone,
	"source" "billing_subscription_source" DEFAULT 'self_service' NOT NULL,
	"remark" varchar(500),
	"version" integer DEFAULT 0 NOT NULL,
	"created_by" integer,
	"updated_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "billing_subscriptions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "billing_usage_events" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "billing_usage_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"tenant_id" integer NOT NULL,
	"metric" varchar(64) NOT NULL,
	"quantity" integer NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"source_type" varchar(64),
	"source_id" varchar(128),
	"idempotency_key" varchar(128) NOT NULL,
	"metadata" jsonb,
	CONSTRAINT "billing_usage_events_idempotency_unique" UNIQUE("tenant_id","metric","idempotency_key")
);
--> statement-breakpoint
ALTER TABLE "billing_usage_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "billing_usage_rollups" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "billing_usage_rollups_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"tenant_id" integer NOT NULL,
	"metric" varchar(64) NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"period_end" timestamp with time zone NOT NULL,
	"used" integer DEFAULT 0 NOT NULL,
	"included" integer,
	"overage_quantity" integer DEFAULT 0 NOT NULL,
	"overage_amount" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_usage_rollups_scope_unique" UNIQUE("tenant_id","metric","period_start")
);
--> statement-breakpoint
ALTER TABLE "billing_usage_rollups" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "billing_accounts" ADD CONSTRAINT "billing_accounts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_accounts" ADD CONSTRAINT "billing_accounts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_accounts" ADD CONSTRAINT "billing_accounts_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_credit_ledger" ADD CONSTRAINT "billing_credit_ledger_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_invoice_items" ADD CONSTRAINT "billing_invoice_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_invoice_items" ADD CONSTRAINT "billing_invoice_items_invoice_id_billing_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."billing_invoices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_invoice_requests" ADD CONSTRAINT "billing_invoice_requests_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_invoice_requests" ADD CONSTRAINT "billing_invoice_requests_invoice_id_billing_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."billing_invoices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_invoice_requests" ADD CONSTRAINT "billing_invoice_requests_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_invoice_requests" ADD CONSTRAINT "billing_invoice_requests_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_invoices" ADD CONSTRAINT "billing_invoices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_invoices" ADD CONSTRAINT "billing_invoices_subscription_id_billing_subscriptions_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "public"."billing_subscriptions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_invoices" ADD CONSTRAINT "billing_invoices_change_id_billing_subscription_changes_id_fk" FOREIGN KEY ("change_id") REFERENCES "public"."billing_subscription_changes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_invoices" ADD CONSTRAINT "billing_invoices_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_invoices" ADD CONSTRAINT "billing_invoices_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_plan_prices" ADD CONSTRAINT "billing_plan_prices_plan_version_id_billing_plan_versions_id_fk" FOREIGN KEY ("plan_version_id") REFERENCES "public"."billing_plan_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_plan_prices" ADD CONSTRAINT "billing_plan_prices_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_plan_prices" ADD CONSTRAINT "billing_plan_prices_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_plan_version_features" ADD CONSTRAINT "billing_plan_version_features_plan_version_id_billing_plan_versions_id_fk" FOREIGN KEY ("plan_version_id") REFERENCES "public"."billing_plan_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_plan_versions" ADD CONSTRAINT "billing_plan_versions_plan_id_billing_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."billing_plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_plan_versions" ADD CONSTRAINT "billing_plan_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_plan_versions" ADD CONSTRAINT "billing_plan_versions_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_plans" ADD CONSTRAINT "billing_plans_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_plans" ADD CONSTRAINT "billing_plans_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_profiles" ADD CONSTRAINT "billing_profiles_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_profiles" ADD CONSTRAINT "billing_profiles_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_profiles" ADD CONSTRAINT "billing_profiles_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_subscription_changes" ADD CONSTRAINT "billing_subscription_changes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_subscription_changes" ADD CONSTRAINT "billing_subscription_changes_subscription_id_billing_subscriptions_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "public"."billing_subscriptions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_subscription_changes" ADD CONSTRAINT "billing_subscription_changes_from_plan_version_id_billing_plan_versions_id_fk" FOREIGN KEY ("from_plan_version_id") REFERENCES "public"."billing_plan_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_subscription_changes" ADD CONSTRAINT "billing_subscription_changes_to_plan_version_id_billing_plan_versions_id_fk" FOREIGN KEY ("to_plan_version_id") REFERENCES "public"."billing_plan_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_subscription_changes" ADD CONSTRAINT "billing_subscription_changes_from_price_id_billing_plan_prices_id_fk" FOREIGN KEY ("from_price_id") REFERENCES "public"."billing_plan_prices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_subscription_changes" ADD CONSTRAINT "billing_subscription_changes_to_price_id_billing_plan_prices_id_fk" FOREIGN KEY ("to_price_id") REFERENCES "public"."billing_plan_prices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_subscription_changes" ADD CONSTRAINT "billing_subscription_changes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_subscription_changes" ADD CONSTRAINT "billing_subscription_changes_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_subscriptions" ADD CONSTRAINT "billing_subscriptions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_subscriptions" ADD CONSTRAINT "billing_subscriptions_plan_id_billing_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."billing_plans"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_subscriptions" ADD CONSTRAINT "billing_subscriptions_plan_version_id_billing_plan_versions_id_fk" FOREIGN KEY ("plan_version_id") REFERENCES "public"."billing_plan_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_subscriptions" ADD CONSTRAINT "billing_subscriptions_price_id_billing_plan_prices_id_fk" FOREIGN KEY ("price_id") REFERENCES "public"."billing_plan_prices"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_subscriptions" ADD CONSTRAINT "billing_subscriptions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_subscriptions" ADD CONSTRAINT "billing_subscriptions_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_usage_events" ADD CONSTRAINT "billing_usage_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_usage_rollups" ADD CONSTRAINT "billing_usage_rollups_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "billing_credit_ledger_tenant_idx" ON "billing_credit_ledger" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "billing_invoice_items_invoice_idx" ON "billing_invoice_items" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "billing_invoice_requests_tenant_idx" ON "billing_invoice_requests" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "billing_invoices_tenant_idx" ON "billing_invoices" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "billing_invoices_subscription_idx" ON "billing_invoices" USING btree ("subscription_id");--> statement-breakpoint
CREATE INDEX "billing_invoices_status_idx" ON "billing_invoices" USING btree ("status");--> statement-breakpoint
CREATE INDEX "billing_plans_status_idx" ON "billing_plans" USING btree ("status");--> statement-breakpoint
CREATE INDEX "billing_profiles_tenant_idx" ON "billing_profiles" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "billing_subscription_changes_subscription_idx" ON "billing_subscription_changes" USING btree ("subscription_id","status");--> statement-breakpoint
CREATE INDEX "billing_subscriptions_tenant_idx" ON "billing_subscriptions" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "billing_subscriptions_status_idx" ON "billing_subscriptions" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "billing_subscriptions_active_tenant_unique" ON "billing_subscriptions" USING btree ("tenant_id") WHERE "billing_subscriptions"."status" in ('trialing', 'active', 'past_due', 'suspended');--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "billing_accounts" AS PERMISSIVE FOR ALL TO "zenith_app", "zenith_readonly" USING (app_security.is_exempt() OR "billing_accounts"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "billing_accounts"."tenant_id" IS NULL)) WITH CHECK (app_security.is_exempt() OR "billing_accounts"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "billing_accounts"."tenant_id" IS NULL));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "billing_credit_ledger" AS PERMISSIVE FOR ALL TO "zenith_app", "zenith_readonly" USING (app_security.is_exempt() OR "billing_credit_ledger"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "billing_credit_ledger"."tenant_id" IS NULL)) WITH CHECK (app_security.is_exempt() OR "billing_credit_ledger"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "billing_credit_ledger"."tenant_id" IS NULL));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "billing_invoice_items" AS PERMISSIVE FOR ALL TO "zenith_app", "zenith_readonly" USING (app_security.is_exempt() OR "billing_invoice_items"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "billing_invoice_items"."tenant_id" IS NULL)) WITH CHECK (app_security.is_exempt() OR "billing_invoice_items"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "billing_invoice_items"."tenant_id" IS NULL));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "billing_invoice_requests" AS PERMISSIVE FOR ALL TO "zenith_app", "zenith_readonly" USING (app_security.is_exempt() OR "billing_invoice_requests"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "billing_invoice_requests"."tenant_id" IS NULL)) WITH CHECK (app_security.is_exempt() OR "billing_invoice_requests"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "billing_invoice_requests"."tenant_id" IS NULL));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "billing_invoices" AS PERMISSIVE FOR ALL TO "zenith_app", "zenith_readonly" USING (app_security.is_exempt() OR "billing_invoices"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "billing_invoices"."tenant_id" IS NULL)) WITH CHECK (app_security.is_exempt() OR "billing_invoices"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "billing_invoices"."tenant_id" IS NULL));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "billing_profiles" AS PERMISSIVE FOR ALL TO "zenith_app", "zenith_readonly" USING (app_security.is_exempt() OR "billing_profiles"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "billing_profiles"."tenant_id" IS NULL)) WITH CHECK (app_security.is_exempt() OR "billing_profiles"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "billing_profiles"."tenant_id" IS NULL));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "billing_subscription_changes" AS PERMISSIVE FOR ALL TO "zenith_app", "zenith_readonly" USING (app_security.is_exempt() OR "billing_subscription_changes"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "billing_subscription_changes"."tenant_id" IS NULL)) WITH CHECK (app_security.is_exempt() OR "billing_subscription_changes"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "billing_subscription_changes"."tenant_id" IS NULL));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "billing_subscriptions" AS PERMISSIVE FOR ALL TO "zenith_app", "zenith_readonly" USING (app_security.is_exempt() OR "billing_subscriptions"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "billing_subscriptions"."tenant_id" IS NULL)) WITH CHECK (app_security.is_exempt() OR "billing_subscriptions"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "billing_subscriptions"."tenant_id" IS NULL));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "billing_usage_events" AS PERMISSIVE FOR ALL TO "zenith_app", "zenith_readonly" USING (app_security.is_exempt() OR "billing_usage_events"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "billing_usage_events"."tenant_id" IS NULL)) WITH CHECK (app_security.is_exempt() OR "billing_usage_events"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "billing_usage_events"."tenant_id" IS NULL));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "billing_usage_rollups" AS PERMISSIVE FOR ALL TO "zenith_app", "zenith_readonly" USING (app_security.is_exempt() OR "billing_usage_rollups"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "billing_usage_rollups"."tenant_id" IS NULL)) WITH CHECK (app_security.is_exempt() OR "billing_usage_rollups"."tenant_id" = app_security.tenant_id() OR (app_security.is_tenantless() AND "billing_usage_rollups"."tenant_id" IS NULL));