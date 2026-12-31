CREATE TABLE "identity_permission_versions" (
	"user_key" integer PRIMARY KEY NOT NULL,
	"version" uuid DEFAULT gen_random_uuid() NOT NULL
);
--> statement-breakpoint
GRANT SELECT ON "identity_permission_versions" TO zenith_app;
--> statement-breakpoint
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON "identity_permission_versions" FROM zenith_app;
--> statement-breakpoint
CREATE FUNCTION app_security.advance_permission_version() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  previous_key integer;
  next_key integer;
BEGIN
  IF TG_LEVEL = 'STATEMENT' THEN
    next_key := 0;
  ELSE
    IF TG_OP <> 'INSERT' THEN previous_key := (to_jsonb(OLD) ->> TG_ARGV[0])::integer; END IF;
    IF TG_OP <> 'DELETE' THEN next_key := (to_jsonb(NEW) ->> TG_ARGV[0])::integer; END IF;
  END IF;
  INSERT INTO public.identity_permission_versions(user_key, version)
  SELECT user_key, gen_random_uuid()
  FROM (SELECT DISTINCT k AS user_key FROM unnest(ARRAY[previous_key, next_key]) AS a(k) WHERE k IS NOT NULL) keys
  ORDER BY user_key
  ON CONFLICT (user_key) DO UPDATE SET version = EXCLUDED.version;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER users_permission_version
AFTER INSERT OR UPDATE OF status, tenant_id, department_id, user_data_scope OR DELETE ON "users"
FOR EACH ROW EXECUTE FUNCTION app_security.advance_permission_version('id');
--> statement-breakpoint
DO $$
DECLARE
  name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['user_roles', 'user_dept_scopes', 'user_menus', 'user_group_members',
    'identity_user_permissions', 'identity_access_grants'] LOOP
    EXECUTE format('CREATE TRIGGER permission_version AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION app_security.advance_permission_version(%L)', name, 'user_id');
  END LOOP;
  FOREACH name IN ARRAY ARRAY['menus', 'roles', 'role_dept_scopes', 'role_menus', 'user_groups', 'user_group_roles',
    'identity_access_grant_items', 'tenants', 'billing_plans', 'billing_plan_versions', 'billing_plan_version_features'] LOOP
    EXECUTE format('CREATE TRIGGER permission_version AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH STATEMENT EXECUTE FUNCTION app_security.advance_permission_version()', name);
  END LOOP;
END $$;
--> statement-breakpoint
CREATE TRIGGER billing_subscription_permission_version
AFTER INSERT OR UPDATE OF status, plan_id, plan_version_id, tenant_id OR DELETE ON "billing_subscriptions"
FOR EACH STATEMENT EXECUTE FUNCTION app_security.advance_permission_version();
