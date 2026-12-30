import { describe, expect, it } from 'vitest';
import { readMigrationSqlFiles } from '../../test-utils/migration-files';

const migrations = readMigrationSqlFiles(new URL('../../../drizzle', import.meta.url));
const allSql = migrations.join('\n');

describe('app-builder migrations', () => {
  it('creates the static metadata tables with strict tenant RLS and FORCE RLS', () => {
    for (const table of [
      'app_builder_apps',
      'app_builder_releases',
      'app_builder_model_tables',
      'app_builder_audit',
      'app_builder_changes',
    ]) {
      expect(allSql).toContain(`CREATE TABLE "${table}"`);
      expect(allSql).toMatch(new RegExp(`ALTER TABLE "public"\\."${table}" FORCE ROW LEVEL SECURITY`));
      expect(allSql).toContain(`CREATE POLICY "tenant_isolation" ON "${table}"`);
    }
    expect(allSql).toContain('app_builder_apps_tenant_key_unique');
    expect(allSql).toContain('app_builder_releases_app_version_unique');
    expect(allSql).toContain('app_builder_model_tables_app_model_unique');
  });

  it('creates the controlled runtime schema, fence functions and immutable release trigger', () => {
    expect(allSql).toContain('CREATE SCHEMA IF NOT EXISTS app_builder');
    expect(allSql).toContain('GRANT USAGE, CREATE ON SCHEMA app_builder TO zenith_app');
    expect(allSql).toContain('FUNCTION app_security.app_builder_app_id()');
    expect(allSql).toContain('FUNCTION app_security.app_builder_tenant_id()');
    expect(allSql).toContain('app.app_builder_app_id');
    expect(allSql).toContain('app.app_builder_tenant_id');
    expect(allSql).toContain('protect_app_builder_release_immutable');
    expect(allSql).toContain('BEFORE UPDATE OR DELETE ON app_builder_releases');
  });
});
