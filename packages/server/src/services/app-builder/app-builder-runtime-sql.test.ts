import { describe, expect, it } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { AppBuilderDefinition, AppBuilderModel } from '@zenith/shared/app-builder';
import {
  appBuilderFieldCheckConstraintName,
  appBuilderFieldForeignKeyName,
  appBuilderFieldUniqueConstraintName,
  compileAppBuilderManifest,
} from './app-builder-compiler';
import type { AppBuilderActor } from './app-builder-authorization';
import {
  baseMetadataScopeSql,
  buildModelAclSql,
  buildOrderBySql,
  buildRecordWhereSql,
  buildInsertRecordSql,
  columnRef,
  effectiveReadFieldPredicateSql,
  fieldScopePredicateSql,
  mapRecordRow,
  normalizeDecimalString,
  operationScopePredicateSql,
  tableRef,
  throwAppBuilderPgError,
  type AppBuilderRawRecordRow,
} from './app-builder-runtime-sql';

const dialect = new PgDialect({ casing: 'snake_case' });

function compileSql(query: ReturnType<typeof baseMetadataScopeSql>) {
  return dialect.sqlToQuery(query);
}

function model(key: string, overrides: Partial<AppBuilderModel> = {}): AppBuilderModel {
  return {
    key,
    label: key,
    fields: [
      { key: 'name', label: '名称', type: 'text', required: true, unique: true },
      { key: 'amount', label: '金额', type: 'decimal' },
      { key: 'vendor', label: '供应商', type: 'relation', targetModel: 'vendor' },
    ],
    views: [
      {
        key: 'default',
        label: '默认',
        columns: ['name', 'amount'],
        filters: [],
        sort: { field: 'name', direction: 'asc' },
      },
    ],
    policies: [
      {
        role: 'finance',
        scope: 'department',
        operations: ['read', 'update'],
        readFields: ['name', 'amount'],
        writeFields: ['amount'],
      },
      {
        role: 'ops',
        scope: 'own',
        operations: ['read', 'update'],
        readFields: ['name', 'vendor'],
        writeFields: ['name'],
      },
    ],
    actions: [],
    ...overrides,
  };
}

function def(models: AppBuilderModel[]): AppBuilderDefinition {
  const pageModel = models.find((item) => item.views.length > 0) ?? models[0];
  return {
    schemaVersion: 2,
    models,
    forms: [],
    pages: pageModel
      ? [
          {
            key: 'home_list',
            label: '首页',
            component: 'list',
            model: pageModel.key,
            viewKey: pageModel.views[0]!.key,
          },
        ]
      : [],
    navigation: [],
    home: { defaultPageKey: 'home_list', roleEntries: [] },
  };
}

const vendor = model('vendor', {
  fields: [{ key: 'name', label: '名称', type: 'text' }],
  views: [],
  policies: [
    { role: 'finance', scope: 'department', operations: ['read'], readFields: ['name'], writeFields: [] },
    { role: 'ops', scope: 'own', operations: ['read'], readFields: ['name'], writeFields: [] },
  ],
});
const manifest = compileAppBuilderManifest(5, def([model('asset'), vendor]));
const asset = manifest.models[0]!;
const modelsByKey = new Map(manifest.models.map((item) => [item.key, item]));
const actor: AppBuilderActor = { userId: 11, roles: ['finance', 'ops'] };
const app = { id: 5, tenantId: 3 };

describe('app-builder runtime SQL', () => {
  it('builds separate per-role field predicates and ORs operation scope', () => {
    const financePredicate = compileSql(fieldScopePredicateSql(asset, actor, 'read', 'amount', 7));
    expect(financePredicate.sql).toContain('"department_id"');
    expect(financePredicate.sql).not.toContain('"owner_id"');
    expect(financePredicate.params).toEqual([7]);

    const opsPredicate = compileSql(fieldScopePredicateSql(asset, actor, 'read', 'vendor', 7));
    expect(opsPredicate.sql).toContain('"owner_id"');
    expect(opsPredicate.sql).not.toContain('"department_id"');
    expect(opsPredicate.params).toEqual([11]);

    const operationPredicate = compileSql(operationScopePredicateSql(asset, actor, 'read', 7));
    expect(operationPredicate.sql).toContain('"department_id"');
    expect(operationPredicate.sql).toContain('"owner_id"');
    expect(operationPredicate.sql).toContain(' OR ');
  });

  it('includes target record readability in relation field predicates', () => {
    const relationPredicate = compileSql(
      effectiveReadFieldPredicateSql({
        model: asset,
        modelsByKey,
        actor,
        departmentId: 7,
        fieldKey: 'vendor',
      }),
    );
    expect(relationPredicate.sql).toContain('EXISTS');
    expect(relationPredicate.sql).toContain('"app_builder"."ab_5_vendor"');
    expect(relationPredicate.sql).toContain('"ab_rel_target"."id"');
    expect(relationPredicate.sql).toContain('"ab_rel_target"."archived_at" IS NULL');
    expect(relationPredicate.params).toContain(11);
  });

  it('builds filter / search / sort with per-field predicates and parameterized values', () => {
    const where = compileSql(
      buildRecordWhereSql({
        app,
        model: asset,
        modelsByKey,
        actor,
        departmentId: 7,
        filters: [
          { field: asset.fields[1]!, operator: 'gte', value: '10.5' },
          { field: asset.fields[0]!, operator: 'contains', value: "x%_'" },
        ],
        search: 'hello',
      }),
    );
    expect(where.sql).toContain('"app_id" = $');
    expect(where.sql).toContain('"tenant_id" IS NOT DISTINCT FROM');
    expect(where.sql).toContain('"archived_at" IS NULL');
    expect(where.sql).toContain('"f_amount" >=');
    expect(where.sql.toLowerCase()).toContain('ilike');
    expect(where.params).toContain('10.5');
    expect(where.params.some((param) => typeof param === 'string' && param.includes('x\\%\\_'))).toBe(true);
    expect(where.params).toContain('%hello%');

    const sort = compileSql(
      buildOrderBySql({ fieldKey: 'amount', column: 'f_amount', direction: 'desc' }, asset, modelsByKey, actor, 7),
    );
    expect(sort.sql).toContain('CASE WHEN');
    expect(sort.sql).toContain('"department_id"');
    expect(sort.sql).toContain('DESC NULLS LAST');
  });

  it('builds approval ACL predicate for stage 4 change visibility pushdown', () => {
    const acl = buildModelAclSql({
      app,
      model: asset,
      actor,
      departmentId: 7,
      operations: ['read', 'approve'],
      includeArchived: true,
    });
    const aclPredicate = compileSql(acl.predicate);
    expect(aclPredicate.sql).toContain('"app_id" =');
    expect(aclPredicate.sql).toContain('"tenant_id" IS NOT DISTINCT FROM');
    expect(aclPredicate.sql).not.toContain('"archived_at" IS NULL');
    expect(aclPredicate.sql).toContain('"owner_id"');
    expect(aclPredicate.sql).toContain('"department_id"');
    expect(compileSql(acl.table).sql).toContain('"app_builder"."ab_5_asset"');
  });

  it('parameterizes user values and never interpolates them into SQL text', () => {
    const malicious = "Robert'); DROP TABLE x;--";
    const query = compileSql(
      buildInsertRecordSql({
        model: asset,
        app,
        actor,
        actorId: 11,
        departmentId: 7,
        values: { name: malicious, amount: '12.5' },
      }),
    );
    expect(query.sql).not.toContain('DROP TABLE');
    expect(query.sql).not.toContain('Robert');
    expect(query.params).toContain(malicious);
    expect(query.params).toContain('12.5');
    expect(query.sql).toContain('INSERT INTO "app_builder"."ab_5_asset"');

    expect(() => compileSql(tableRef('ab_5_asset"; DROP TABLE x;--'))).toThrow();
    expect(() => compileSql(columnRef('f_name"; DROP TABLE x;--'))).toThrow();
  });

  it('maps rows with field masking and decimal normalization', () => {
    expect(normalizeDecimalString('12.340000')).toBe('12.34');
    expect(normalizeDecimalString('12.000000')).toBe('12');
    expect(normalizeDecimalString('-0.000000')).toBe('0');
    const row: AppBuilderRawRecordRow = {
      id: 9,
      revision: 2,
      created_at: new Date('2026-01-02T03:04:05Z'),
      updated_at: new Date('2026-01-02T03:04:06Z'),
      __owner_id: 11,
      __department_id: 7,
      f_name: 'asset',
      f_amount: '100.500000',
      f_vendor: 8,
    };
    const masked = mapRecordRow(asset, new Set(['name']), row);
    expect(masked.values).toEqual({ name: 'asset' });
    expect(masked.id).toBe(9);
    expect(masked.revision).toBe(2);
    expect(masked.createdAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    const full = mapRecordRow(asset, new Set(['name', 'amount', 'vendor']), row);
    expect(full.values).toEqual({ name: 'asset', amount: '100.5', vendor: 8 });
  });

  it('maps PostgreSQL constraint violations to friendly HTTP 400 errors', () => {
    const cases = [
      {
        error: { code: '23505', constraint_name: appBuilderFieldUniqueConstraintName(asset.tableName, 'name') },
        message: '字段「名称」的值已存在',
      },
      {
        error: { code: '23503', constraint_name: appBuilderFieldForeignKeyName(asset.tableName, 'vendor') },
        message: '字段「供应商」关联的记录不存在',
      },
      {
        error: { code: '23514', constraint_name: appBuilderFieldCheckConstraintName(asset.tableName, 'name') },
        status: 400,
        message: '字段「名称」取值不在允许范围内',
      },
      { error: { code: '23502' }, status: 400, message: '缺少必填字段或必填值为空' },
      { error: { code: '22P02' }, status: 400, message: '字段值格式或范围不正确' },
      { error: { code: '42P01' }, status: 409, message: '应用运行时数据表尚未就绪，请重新发布应用' },
    ];
    for (const item of cases) {
      let caught: unknown;
      try {
        throwAppBuilderPgError(item.error, asset);
      } catch (error) {
        caught = error;
      }
      expect(caught, item.message).toMatchObject({
        status: 'status' in item ? item.status : 400,
        message: item.message,
      });
    }
  });
});
