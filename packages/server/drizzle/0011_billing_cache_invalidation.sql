CREATE TRIGGER billing_plans_cache_invalidate
  AFTER INSERT OR UPDATE OR DELETE ON "billing_plans"
  FOR EACH ROW EXECUTE FUNCTION notify_cache_invalidate();--> statement-breakpoint
CREATE TRIGGER billing_plan_versions_cache_invalidate
  AFTER INSERT OR UPDATE OR DELETE ON "billing_plan_versions"
  FOR EACH ROW EXECUTE FUNCTION notify_cache_invalidate('plan_id');--> statement-breakpoint
CREATE TRIGGER billing_plan_version_features_cache_invalidate
  AFTER INSERT OR UPDATE OR DELETE ON "billing_plan_version_features"
  FOR EACH ROW EXECUTE FUNCTION notify_cache_invalidate('plan_version_id');--> statement-breakpoint
CREATE TRIGGER billing_subscriptions_cache_invalidate
  AFTER INSERT OR UPDATE OR DELETE ON "billing_subscriptions"
  FOR EACH ROW EXECUTE FUNCTION notify_cache_invalidate('tenant_id');
