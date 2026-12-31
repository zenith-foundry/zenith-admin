import { describe, expect, it } from 'vitest';
import type { AppBuilderDefinition, AppBuilderModel } from '@zenith/shared/app-builder';
import { compileAppBuilderManifest } from './app-builder-compiler';
import {
  approvalReservedFieldKeys,
  assertNoReservedApprovalChanges,
  canOperateOnRow,
  canWriteFieldOnRow,
  coerceFieldWriteValue,
  isReservedApprovalUpdateField,
  matchingModelPolicies,
  parseRecordFilters,
  resolveEffectiveReadFields,
  resolveRecordSort,
  resolveRowGrants,
  type AppBuilderActor,
} from './app-builder-authorization';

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

function model(key: string, overrides: Partial<AppBuilderModel> = {}): AppBuilderModel {
  return {
    key,
    label: key,
    fields: [
      { key: 'name', label: '名称', type: 'text', required: true },
      { key: 'amount', label: '金额', type: 'decimal' },
      { key: 'note', label: '备注', type: 'text' },
      { key: 'status', label: '状态', type: 'enum', options: ['active', 'done'] },
      { key: 'target', label: '目标', type: 'relation', targetModel: 'target' },
    ],
    views: [
      {
        key: 'default',
        label: '默认',
        columns: ['name', 'amount', 'note'],
        filters: ['name'],
        sort: { field: 'name', direction: 'desc' },
      },
    ],
    policies: [],
    actions: [],
    ...overrides,
  };
}

const targetModel: AppBuilderModel = model('target', {
  fields: [{ key: 'title', label: '标题', type: 'text' }],
  views: [],
});

const multiRoleModel: AppBuilderModel = model('asset', {
  policies: [
    {
      role: 'finance',
      scope: 'department',
      operations: ['read', 'create', 'update', 'export', 'approve'],
      readFields: ['name', 'amount', 'target'],
      writeFields: ['amount'],
    },
    {
      role: 'maintenance',
      scope: 'own',
      operations: ['read', 'update', 'archive', 'approve'],
      readFields: ['name', 'note'],
      writeFields: ['note', 'status'],
    },
  ],
  actions: [
    {
      key: 'retire',
      label: '报废',
      mode: 'ledger',
      inputs: [],
      steps: [
        {
          key: 'update_status',
          kind: 'update',
          target: { kind: 'main' },
          values: { status: { kind: 'literal', value: 'done' } },
        },
      ],
    },
    {
      key: 'push_status',
      label: '备注',
      mode: 'immediate',
      inputs: [],
      steps: [
        {
          key: 'update_note',
          kind: 'update',
          target: { kind: 'main' },
          values: { note: { kind: 'literal', value: 'updated' } },
        },
      ],
    },
    {
      key: 'archive_it',
      label: '归档',
      mode: 'ledger',
      inputs: [],
      steps: [{ key: 'archive_main', kind: 'archive', target: { kind: 'main' } }],
    },
  ],
});

const manifest = compileAppBuilderManifest(3, def([multiRoleModel, targetModel]));
const asset = manifest.models.find((item) => item.key === 'asset')!;
const target = manifest.models.find((item) => item.key === 'target')!;
const modelsByKey = new Map(manifest.models.map((item) => [item.key, item]));

const actor: AppBuilderActor = { userId: 10, roles: ['finance', 'maintenance'] };

describe('app-builder multi-role authorization', () => {
  it('binds all matched roles in actor.roles order without deduplicating cross role windows', () => {
    expect(matchingModelPolicies(asset, actor).map((policy) => policy.role)).toEqual(['finance', 'maintenance']);
    expect(matchingModelPolicies(asset, { userId: 10, roles: ['unknown'] })).toEqual([]);
    expect(matchingModelPolicies(asset, { roles: ['maintenance'] }).map((policy) => policy.role)).toEqual([
      'maintenance',
    ]);
  });

  it('merges per-operation row scope and computes per-field grants on the exact row', () => {
    const ownRow = { ownerId: 10, departmentId: 99 };
    const deptRow = { ownerId: 99, departmentId: 5 };
    const bothRow = { ownerId: 10, departmentId: 5 };

    expect(resolveRowGrants(asset, actor, 5, ownRow).readFields).toEqual(new Set(['name', 'note']));
    // resolveRowGrants 只做角色策略字段并集；关联目标可读性再由 effectiveReadFieldPredicateSql / 响应掩码收窄
    expect(resolveRowGrants(asset, actor, 5, deptRow).readFields).toEqual(new Set(['name', 'amount', 'target']));
    expect(resolveRowGrants(asset, actor, 5, bothRow).readFields).toEqual(
      new Set(['name', 'amount', 'note', 'target']),
    );

    expect(canOperateOnRow(asset, actor, 5, 'update', ownRow)).toBe(true);
    expect(canOperateOnRow(asset, actor, 5, 'update', deptRow)).toBe(true);
    expect(canOperateOnRow(asset, actor, 5, 'archive', ownRow)).toBe(true);
    expect(canOperateOnRow(asset, actor, 5, 'archive', deptRow)).toBe(false);

    // 甲角色字段不能借用乙角色范围：ownRow 只有 maintenance 窗口，不能写 finance 的 amount
    expect(canWriteFieldOnRow(asset, actor, 5, 'update', 'note', ownRow)).toBe(true);
    expect(canWriteFieldOnRow(asset, actor, 5, 'update', 'amount', ownRow)).toBe(false);
    expect(canWriteFieldOnRow(asset, actor, 5, 'update', 'amount', deptRow)).toBe(true);
    expect(canWriteFieldOnRow(asset, actor, 5, 'update', 'note', deptRow)).toBe(false);
    expect(canWriteFieldOnRow(asset, actor, 5, 'update', 'note', bothRow)).toBe(true);
    expect(canWriteFieldOnRow(asset, actor, 5, 'update', 'amount', bothRow)).toBe(true);
  });

  it('hides relation fields when the target model has no read policy for the actor', () => {
    const readable = resolveEffectiveReadFields(asset, actor, modelsByKey);
    expect(readable.has('target')).toBe(false);
    const targetReadable = resolveEffectiveReadFields(
      asset,
      actor,
      new Map([
        ...modelsByKey,
        [
          'target',
          {
            ...target,
            policies: [
              {
                role: 'finance',
                scope: 'department',
                operations: ['read'],
                readFields: ['title'],
                writeFields: [],
              },
            ],
          },
        ],
      ]),
    );
    expect(targetReadable.has('target')).toBe(true);
  });

  it('protects fields covered by approval update actions from direct modification', () => {
    expect([...approvalReservedFieldKeys(asset)]).toEqual(['status']);
    expect(isReservedApprovalUpdateField(asset, 'status')).toBe(true);
    expect(isReservedApprovalUpdateField(asset, 'name')).toBe(false);
    expect(() => assertNoReservedApprovalChanges(asset, { status: 'active' }, { status: 'active' })).not.toThrow();
    expect(() => assertNoReservedApprovalChanges(asset, { status: 'done' }, { status: 'active' })).toThrow();
  });

  it('parses filters with operator whitelist and rejects unreadable fields', () => {
    const readable = new Set(['name', 'amount', 'note', 'status']);
    const filters = parseRecordFilters(
      JSON.stringify({
        name: { contains: 'a' },
        amount: { gte: '10.50', lt: 100 },
        status: ['active', 'done'],
        note: null,
        ignoredIsNull: undefined,
      }),
      asset,
      readable,
    );
    expect(filters.map((filter) => `${filter.field.key}:${filter.operator}`)).toEqual([
      'name:contains',
      'amount:gte',
      'amount:lt',
      'status:in',
      'note:eq',
    ]);
    expect(() => parseRecordFilters('{bad json', asset, readable)).toThrow();
    expect(() => parseRecordFilters(JSON.stringify({ missing: 1 }), asset, readable)).toThrow();
    expect(() => parseRecordFilters(JSON.stringify({ amount: 1 }), asset, new Set(['name']))).toThrow();
    expect(() => parseRecordFilters(JSON.stringify({ amount: { regex: 'x' } }), asset, readable)).toThrow();
    expect(() => parseRecordFilters(JSON.stringify({ amount: { contains: '1' } }), asset, readable)).toThrow();
  });

  it('resolves sort with readable field checks and view fallback', () => {
    const readable = new Set(['name', 'amount']);
    expect(resolveRecordSort({ sortField: 'amount', sortDirection: 'desc' }, asset, readable)).toMatchObject({
      fieldKey: 'amount',
      direction: 'desc',
    });
    expect(resolveRecordSort({}, asset, readable)).toMatchObject({ fieldKey: 'name', direction: 'desc' });
    expect(resolveRecordSort({}, asset, new Set(['amount']))).toMatchObject({ fieldKey: null, direction: 'desc' });
    expect(() => resolveRecordSort({ sortField: 'note' }, asset, readable)).toThrow();
    expect(() => resolveRecordSort({ sortField: 'unknown' }, asset, readable)).toThrow();
  });

  it('coerces typed write values and rejects invalid formats', () => {
    const fieldMap = new Map(asset.fields.map((field) => [field.key, field]));
    expect(coerceFieldWriteValue(fieldMap.get('amount')!, '100.50')).toBe('100.50');
    expect(coerceFieldWriteValue(fieldMap.get('amount')!, 12.5)).toBe('12.5');
    expect(coerceFieldWriteValue(fieldMap.get('status')!, 'active')).toBe('active');
    expect(coerceFieldWriteValue(fieldMap.get('status')!, null)).toBeNull();
    expect(() => coerceFieldWriteValue(fieldMap.get('status')!, 'missing')).toThrow();
    expect(() => coerceFieldWriteValue(fieldMap.get('amount')!, '1e3')).toThrow();
    expect(() => coerceFieldWriteValue(fieldMap.get('amount')!, '1234567890123456789')).toThrow();
    expect(coerceFieldWriteValue({ ...fieldMap.get('name')!, type: 'integer', label: '数量' }, '42')).toBe(42);
    expect(coerceFieldWriteValue({ ...fieldMap.get('name')!, type: 'date', label: '日期' }, '2026-02-28')).toBe(
      '2026-02-28',
    );
    expect(() =>
      coerceFieldWriteValue({ ...fieldMap.get('name')!, type: 'date', label: '日期' }, '2026-02-30'),
    ).toThrow();
    expect(() => coerceFieldWriteValue(fieldMap.get('target')!, 0)).toThrow();
  });
});
