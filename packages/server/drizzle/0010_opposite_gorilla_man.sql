ALTER TABLE "tenant_package_features" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant_packages" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "tenant_package_features" CASCADE;--> statement-breakpoint
DROP TABLE "tenant_packages" CASCADE;--> statement-breakpoint
ALTER TABLE "tenants" DROP COLUMN "expire_at";--> statement-breakpoint
ALTER TABLE "tenants" DROP COLUMN "max_users";--> statement-breakpoint
ALTER TABLE "tenants" DROP COLUMN "package_id";--> statement-breakpoint
ALTER TABLE "public"."billing_accounts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."billing_credit_ledger" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."billing_invoice_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."billing_invoice_requests" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."billing_invoices" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."billing_profiles" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."billing_subscription_changes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."billing_subscriptions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."billing_usage_events" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."billing_usage_rollups" FORCE ROW LEVEL SECURITY;
