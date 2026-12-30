-- 应用搭建平台运行时基础设施：
-- 1. `app_builder` 受控 schema 存放编译器生成的每应用每模型强类型动态表；
-- 2. `app_security` 事务级 app / tenant fence 函数（动态表 RLS 策略依赖）；
-- 3. 发布版本不可变保护触发器。
CREATE SCHEMA IF NOT EXISTS app_builder;
--> statement-breakpoint

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'zenith_app_builder_publisher') THEN
    CREATE ROLE zenith_app_builder_publisher NOLOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
END $$;
--> statement-breakpoint
GRANT zenith_app TO zenith_app_builder_publisher;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app_builder FROM zenith_app;
--> statement-breakpoint
GRANT USAGE ON SCHEMA app_builder TO zenith_app;
--> statement-breakpoint
GRANT USAGE, CREATE ON SCHEMA app_builder TO zenith_app_builder_publisher;
--> statement-breakpoint
GRANT USAGE ON SCHEMA app_builder TO zenith_readonly;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION app_security.app_builder_app_id() RETURNS integer
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT NULLIF(current_setting('app.app_builder_app_id', true), '')::integer
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION app_security.app_builder_tenant_id() RETURNS integer
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT NULLIF(current_setting('app.app_builder_tenant_id', true), '')::integer
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION app_security.app_builder_app_id() FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_security.app_builder_tenant_id() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_security.app_builder_app_id() TO zenith_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_security.app_builder_tenant_id() TO zenith_app;
--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'zenith_readonly') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_security.app_builder_app_id() TO zenith_readonly';
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_security.app_builder_tenant_id() TO zenith_readonly';
  END IF;
END $$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION app_security.protect_app_builder_release_immutable()
RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  -- 允许随所属应用 / 租户删除而级联清理；直接改写或删除发布版本仍然拒绝。
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM app_builder_apps WHERE id = OLD.app_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'app_builder_releases 为不可变发布版本，禁止 %', TG_OP;
END;
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION app_security.protect_app_builder_release_immutable() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_security.protect_app_builder_release_immutable() TO zenith_app;
--> statement-breakpoint
GRANT USAGE ON SCHEMA app_security TO zenith_app_builder_publisher;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_security.app_builder_app_id() TO zenith_app_builder_publisher;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_security.app_builder_tenant_id() TO zenith_app_builder_publisher;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_security.protect_app_builder_release_immutable() TO zenith_app_builder_publisher;
--> statement-breakpoint

DROP TRIGGER IF EXISTS app_builder_releases_immutable ON app_builder_releases;
--> statement-breakpoint
CREATE TRIGGER app_builder_releases_immutable
BEFORE UPDATE OR DELETE ON app_builder_releases
FOR EACH ROW EXECUTE FUNCTION app_security.protect_app_builder_release_immutable();
