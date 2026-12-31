import { describe, expect, it } from 'vitest';
import {
  compileAppBuilderDefinition,
  type AppBuilderDefinition,
  type AppBuilderModel,
} from '@zenith/shared/app-builder';
import {
  appBuilderFieldForeignKeyName,
  appBuilderFieldUniqueConstraintName,
  appBuilderObjectName,
  assertSafePhysicalColumnName,
  assertSafePhysicalTableName,
  buildCreateModelTableStatements,
  buildRelationForeignKeyStatement,
  compileAppBuilderManifest,
  physicalFieldColumnName,
  physicalModelTableName,
} from './app-builder-compiler';

function model(key: string, overrides: Partial<AppBuilderModel> = {}): AppBuilderModel {
  return {
    key,
    label: `${key} label`,
    fields: [
      { key: 'code', label: '编码', type: 'text', required: true, unique: true, indexed: true },
      { key: 'status', label: '状态', type: 'enum', required: true, options: ['active', 'idle'] },
      { key: 'amount', label: '金额', type: 'decimal' },
    ],
    views: [
      {
        key: 'default',
        label: '默认视图',
        columns: ['code', 'status'],
        filters: ['status'],
        sort: { field: 'code', direction: 'asc' },
      },
    ],
    policies: [
      {
        role: 'admin',
        scope: 'all',
        operations: ['read', 'create', 'update', 'archive', 'export', 'approve'],
        readFields: ['code', 'status', 'amount'],
        writeFields: ['code', 'status', 'amount'],
      },
    ],
    actions: [],
    ...overrides,
  };
}

function definition(models: AppBuilderModel[]): AppBuilderDefinition {
  const first = models[0];
  const pageModel = models.find((item) => item.views.length > 0) ?? first;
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

describe('app-builder compiler', () => {
  it('validates shared definition issues and compiles deterministic physical identifiers', () => {
    const invalid = compileAppBuilderDefinition(
      definition([
        model('asset', {
          fields: [
            { key: 'vendor', label: '供应商', type: 'relation', targetModel: 'missing' },
            { key: 'status', label: '状态', type: 'enum', options: [] },
          ],
          views: [{ key: 'v', label: 'v', columns: ['missing'], filters: [] }],
        }),
      ]),
    );
    expect(invalid.ok).toBe(false);
    if (invalid.ok) throw new Error('expected invalid');
    const codes = invalid.issues.map((issue) => issue.code);
    expect(codes).toContain('unknown_relation_target');
    expect(codes).toContain('enum_options_required');
    expect(codes).toContain('unknown_view_column');

    const manifest = compileAppBuilderManifest(7, definition([model('asset')]));
    expect(manifest.compilerVersion).toBe(1);
    expect(manifest.models[0]?.tableName).toBe('ab_7_asset');
    expect(manifest.models[0]?.tableName).toBe(physicalModelTableName(7, 'asset'));
    expect(manifest.models[0]?.fields[0]?.column).toBe('f_code');
    expect(manifest.models[0]?.fields[0]?.column).toBe(physicalFieldColumnName('code'));
  });

  it('rejects identifier injection and enforces whitelist regexes', () => {
    expect(() => physicalModelTableName(0, 'asset')).toThrow();
    expect(() => physicalModelTableName(1, 'Asset')).toThrow();
    expect(() => physicalModelTableName(1, 'asset;drop')).toThrow();
    expect(() => physicalFieldColumnName('code" OR 1=1')).toThrow();
    expect(() => assertSafePhysicalTableName('public.other')).toThrow();
    expect(() => assertSafePhysicalColumnName('owner_id')).toThrow();
    expect(assertSafePhysicalTableName('ab_12_asset')).toBe('ab_12_asset');
    expect(assertSafePhysicalColumnName('f_code')).toBe('f_code');
    const longName = appBuilderObjectName(`ab_12_${'a'.repeat(31)}`, 'idx', 'b'.repeat(31));
    expect(longName.length).toBeLessThanOrEqual(63);
    expect(longName).toMatch(/^[a-z][a-z0-9_]*$/);
    expect(appBuilderObjectName(`ab_12_${'a'.repeat(31)}`, 'idx', 'b'.repeat(31))).toBe(longName);
  });

  it('generates strongly typed columns, constraints, indexes and FORCE RLS with tenant+app fence', () => {
    const modelWithAllTypes: AppBuilderModel = model('asset', {
      fields: [
        { key: 'code', label: '编码', type: 'text', required: true, unique: true, indexed: true },
        { key: 'qty', label: '数量', type: 'integer', required: true },
        { key: 'amount', label: '金额', type: 'decimal' },
        { key: 'active', label: '启用', type: 'boolean' },
        { key: 'biz_date', label: '日期', type: 'date' },
        { key: 'status', label: '状态', type: 'enum', required: true, options: ["a'b", 'idle'] },
        { key: 'vendor', label: '供应商', type: 'relation', targetModel: 'vendor' },
      ],
    });
    const manifest = compileAppBuilderManifest(1, definition([modelWithAllTypes, model('vendor')]));
    const asset = manifest.models[0]!;
    const sql = buildCreateModelTableStatements(asset).join('\n');
    expect(sql).toContain('CREATE TABLE "app_builder"."ab_1_asset"');
    expect(sql).toContain('"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY');
    expect(sql).toContain('"tenant_id" integer');
    expect(sql).toContain('"app_id" integer NOT NULL');
    expect(sql).toContain('"revision" integer NOT NULL DEFAULT 1');
    expect(sql).toContain('"owner_id" integer NOT NULL');
    expect(sql).toContain('"department_id" integer');
    expect(sql).toContain('"archived_at" timestamptz');
    expect(sql).toContain('"f_code" text NOT NULL');
    expect(sql).toContain('"f_qty" integer NOT NULL');
    expect(sql).toContain('"f_amount" numeric(24, 6)');
    expect(sql).toContain('"f_active" boolean');
    expect(sql).toContain('"f_biz_date" date');
    expect(sql).toContain('"f_status" text NOT NULL');
    expect(sql).toContain('"f_vendor" integer');
    expect(sql).toContain(
      `CONSTRAINT "${appBuilderFieldUniqueConstraintName('ab_1_asset', 'code')}" UNIQUE ("f_code")`,
    );
    expect(sql).toContain("CHECK (\"f_status\" IN ('a''b', 'idle'))");
    expect(sql).toContain(`"${appBuilderObjectName('ab_1_asset', 'app_id_uq', '')}" UNIQUE ("app_id", "id")`);
    expect(sql).toContain('CREATE INDEX');
    expect(sql).toContain('ENABLE ROW LEVEL SECURITY');
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).toContain('CREATE POLICY "tenant_isolation" ON "app_builder"."ab_1_asset"');
    expect(sql).toContain('app_security.app_builder_tenant_id()');
    expect(sql).toContain('app_security.app_builder_app_id()');
    expect(sql).not.toContain('FOREIGN KEY');
  });

  it('compiles a composite foreign key to the same application', () => {
    const asset = model('asset', {
      fields: [...model('asset').fields, { key: 'vendor', label: '供应商', type: 'relation', targetModel: 'vendor' }],
    });
    const manifest = compileAppBuilderManifest(2, definition([asset, model('vendor')]));
    const [source, target] = manifest.models;
    const relation = source!.fields.find(({ key }) => key === 'vendor')!;
    const statement = buildRelationForeignKeyStatement(source!, relation, target!);
    expect(statement).toContain(appBuilderFieldForeignKeyName('ab_2_asset', 'vendor'));
    expect(statement).toContain(
      'FOREIGN KEY ("app_id", "f_vendor") REFERENCES "app_builder"."ab_2_vendor" ("app_id", "id") ON DELETE RESTRICT',
    );
  });
});
