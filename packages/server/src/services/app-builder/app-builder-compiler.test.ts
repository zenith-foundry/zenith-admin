import { describe, expect, it } from 'vitest';
import type { AppBuilderDefinition, AppBuilderModel } from '@zenith/shared/app-builder';
import {
  appBuilderFieldForeignKeyName,
  appBuilderFieldUniqueConstraintName,
  appBuilderObjectName,
  assertSafePhysicalColumnName,
  assertSafePhysicalTableName,
  buildAppBuilderPublishDdl,
  buildAppBuilderPublishPlan,
  buildCreateModelTableStatements,
  collectAppBuilderCompatibilityIssues,
  compileAppBuilderManifest,
  physicalFieldColumnName,
  physicalModelTableName,
  validateAppBuilderDefinition,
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
  return { schemaVersion: 1, models };
}

describe('app-builder compiler', () => {
  it('validates shared definition issues and compiles deterministic physical identifiers', () => {
    const invalid = validateAppBuilderDefinition(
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

  it('builds additive publish plans with composite same-app foreign keys after tables exist', () => {
    const vendor = model('vendor');
    const asset = model('asset', {
      fields: [...model('asset').fields, { key: 'vendor', label: '供应商', type: 'relation', targetModel: 'vendor' }],
    });
    const manifest = compileAppBuilderManifest(2, definition([asset, vendor]));
    const plan = buildAppBuilderPublishPlan({ manifest, existingModels: new Map(), rowCounts: new Map() });
    expect(plan.newModels.map((item) => item.key)).toEqual(['asset', 'vendor']);
    expect(plan.foreignKeys).toHaveLength(1);
    const ddl = buildAppBuilderPublishDdl(plan);
    const tableIndex = ddl.findIndex((statement) => statement.startsWith('CREATE TABLE "app_builder"."ab_2_vendor"'));
    const fkIndex = ddl.findIndex((statement) =>
      statement.includes(`CONSTRAINT "${appBuilderFieldForeignKeyName('ab_2_asset', 'vendor')}"`),
    );
    expect(tableIndex).toBeGreaterThanOrEqual(0);
    expect(fkIndex).toBeGreaterThan(tableIndex);
    expect(ddl[fkIndex]).toContain(
      'FOREIGN KEY ("app_id", "f_vendor") REFERENCES "app_builder"."ab_2_vendor" ("app_id", "id") ON DELETE RESTRICT',
    );
  });

  it('allows compatible additive fields and rejects destructive changes', () => {
    const existing = compileAppBuilderManifest(1, definition([model('asset')])).models[0]!;
    const existingMap = new Map([[existing.key, existing]]);
    const optionalAdded = model('asset', {
      fields: [...model('asset').fields, { key: 'remark', label: '备注', type: 'text' }],
    });
    expect(
      collectAppBuilderCompatibilityIssues({
        definition: definition([optionalAdded]),
        existingModels: existingMap,
        rowCounts: new Map([['asset', 10]]),
      }),
    ).toEqual([]);

    const requiredAdded = model('asset', {
      fields: [...model('asset').fields, { key: 'serial', label: '序列号', type: 'text', required: true }],
    });
    const requiredIssues = collectAppBuilderCompatibilityIssues({
      definition: definition([requiredAdded]),
      existingModels: existingMap,
      rowCounts: new Map([['asset', 1]]),
    });
    expect(requiredIssues.map((issue) => issue.code)).toContain('new_required_field_requires_backfill');

    expect(
      collectAppBuilderCompatibilityIssues({
        definition: definition([requiredAdded]),
        existingModels: existingMap,
        rowCounts: new Map([['asset', 0]]),
      }),
    ).toEqual([]);

    const relaxed = model('asset', {
      fields: model('asset').fields.map((field) => (field.key === 'code' ? { ...field, required: false } : field)),
    });
    expect(
      collectAppBuilderCompatibilityIssues({
        definition: definition([relaxed]),
        existingModels: existingMap,
        rowCounts: new Map([['asset', 1]]),
      }).map((issue) => issue.code),
    ).toContain('destructive_field_change');

    const removedField = model('asset', {
      fields: model('asset').fields.filter((field) => field.key !== 'amount'),
    });
    expect(
      collectAppBuilderCompatibilityIssues({
        definition: definition([removedField]),
        existingModels: existingMap,
        rowCounts: new Map(),
      }).map((issue) => issue.code),
    ).toContain('destructive_field_removed');

    expect(
      collectAppBuilderCompatibilityIssues({
        definition: definition([model('other')]),
        existingModels: existingMap,
        rowCounts: new Map(),
      }).map((issue) => issue.code),
    ).toContain('destructive_model_removed');
  });

  it('plans add-column DDL for compatible fields on existing models', () => {
    const existing = compileAppBuilderManifest(1, definition([model('asset')])).models[0]!;
    const next = model('asset', {
      fields: [...model('asset').fields, { key: 'remark', label: '备注', type: 'text' }],
    });
    const manifest = compileAppBuilderManifest(1, definition([next]));
    const plan = buildAppBuilderPublishPlan({
      manifest,
      existingModels: new Map([['asset', existing]]),
      rowCounts: new Map([['asset', 5]]),
    });
    expect(plan.newModels).toEqual([]);
    expect(plan.addedFields).toHaveLength(1);
    const ddl = buildAppBuilderPublishDdl(plan).join('\n');
    expect(ddl).toContain('ALTER TABLE "app_builder"."ab_1_asset" ADD COLUMN "f_remark" text');
    expect(ddl).not.toContain('NOT NULL');
  });

  it('permits required new fields on empty existing tables with NOT NULL', () => {
    const existing = compileAppBuilderManifest(1, definition([model('asset')])).models[0]!;
    const next = model('asset', {
      fields: [...model('asset').fields, { key: 'serial', label: '序列号', type: 'text', required: true }],
    });
    const manifest = compileAppBuilderManifest(1, definition([next]));
    const plan = buildAppBuilderPublishPlan({
      manifest,
      existingModels: new Map([['asset', existing]]),
      rowCounts: new Map([['asset', 0]]),
    });
    expect(buildAppBuilderPublishDdl(plan).join('\n')).toContain(
      'ALTER TABLE "app_builder"."ab_1_asset" ADD COLUMN "f_serial" text NOT NULL',
    );
  });
});
