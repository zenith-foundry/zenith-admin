import { describe, expect, it } from 'vitest';
import { appBuilderDefinitionSchema, compileAppBuilderDefinition, type AppBuilderDefinition } from './definition';

function deviceLedger(): AppBuilderDefinition {
  return {
    schemaVersion: 1,
    models: [
      {
        key: 'device',
        label: '设备资产',
        fields: [
          { key: 'asset_no', label: '资产编号', type: 'text', required: true, unique: true, indexed: true },
          { key: 'price', label: '原值', type: 'decimal' },
          { key: 'status', label: '状态', type: 'enum', options: ['in_use', 'idle', 'scrapped'], required: true },
          { key: 'parent', label: '上级设备', type: 'relation', targetModel: 'device' },
        ],
        views: [
          {
            key: 'active_devices',
            label: '在用设备',
            columns: ['asset_no', 'status'],
            filters: ['status'],
            sort: { field: 'asset_no', direction: 'asc' },
          },
        ],
        policies: [
          {
            role: 'asset_admin',
            scope: 'all',
            operations: ['read', 'create', 'update', 'archive', 'export', 'approve'],
            readFields: ['asset_no', 'price', 'status', 'parent'],
            writeFields: ['asset_no', 'price', 'status', 'parent'],
          },
          {
            role: 'asset_viewer',
            scope: 'department',
            operations: ['read'],
            readFields: ['asset_no', 'status'],
            writeFields: [],
          },
        ],
        actions: [
          {
            key: 'scrap',
            label: '报废',
            kind: 'update',
            fields: ['status'],
            approval: true,
          },
          { key: 'archive_device', label: '归档', kind: 'archive', fields: [], approval: false },
        ],
      },
    ],
  };
}

describe('compileAppBuilderDefinition', () => {
  it('accepts a self-referencing device ledger and preserves order', () => {
    const result = compileAppBuilderDefinition(deviceLedger());
    expect(result.ok).toBe(true);
    expect(result.definition?.models[0]?.fields.map((field) => field.key)).toEqual([
      'asset_no',
      'price',
      'status',
      'parent',
    ]);
    expect(result.issues).toEqual([]);
  });

  it('does not impose relation cycle restrictions', () => {
    const definition: AppBuilderDefinition = {
      schemaVersion: 1,
      models: [
        {
          key: 'device',
          label: '设备',
          fields: [{ key: 'owner', label: '责任人', type: 'relation', targetModel: 'person' }],
          views: [],
          policies: [],
          actions: [],
        },
        {
          key: 'person',
          label: '人员',
          fields: [{ key: 'device', label: '设备', type: 'relation', targetModel: 'device' }],
          views: [],
          policies: [],
          actions: [],
        },
      ],
    };
    expect(compileAppBuilderDefinition(definition).ok).toBe(true);
  });

  it('reports cross-reference and type-specific issues in stable document order', () => {
    const definition = deviceLedger();
    const model = definition.models[0]!;
    model.fields[2]!.options = [];
    model.fields[3]!.targetModel = 'missing';
    model.views[0]!.columns = ['asset_no', 'ghost', 'ghost'];
    model.views[0]!.sort = { field: 'nope', direction: 'asc' };
    model.policies[0]!.readFields = ['asset_no', 'hidden'];
    model.policies[0]!.role = 'asset_viewer';
    model.actions[0]!.fields = ['status', 'missing_field'];
    model.actions[1]!.fields = ['ghost'];
    const result = compileAppBuilderDefinition(definition);
    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => `${issue.path}:${issue.code}`)).toEqual([
      'models[0].fields[2].options:enum_options_required',
      'models[0].fields[3].targetModel:unknown_relation_target',
      'models[0].views[0].columns:duplicate_view_column',
      'models[0].views[0].columns[1]:unknown_view_column',
      'models[0].views[0].columns[2]:unknown_view_column',
      'models[0].views[0].sort.field:unknown_sort_field',
      'models[0].policies[0].readFields[1]:unknown_read_field',
      'models[0].policies[1].role:duplicate_policy_role',
      'models[0].actions[0].fields[1]:unknown_action_field',
      'models[0].actions[1].fields[0]:unknown_action_field',
    ]);
  });

  it('rejects duplicate keys and malformed field contract combinations', () => {
    const definition = deviceLedger();
    definition.models.push(structuredClone(definition.models[0]!));
    const fields = definition.models[0]!.fields;
    fields[0]!.key = 'price';
    fields[1]!.options = ['legacy'];
    fields[1]!.targetModel = 'device';
    const result = compileAppBuilderDefinition(definition);
    expect(result.ok).toBe(false);
    const codes = result.issues.map((issue) => issue.code);
    expect(codes).toContain('duplicate_model_key');
    expect(codes).toContain('duplicate_field_key');
    expect(codes).toContain('enum_options_not_allowed');
    expect(codes).toContain('relation_target_not_allowed');
  });

  it('enforces lowercase stable keys and bounded labels at the structural schema', () => {
    const definition = deviceLedger();
    definition.models[0]!.key = 'Device-Ledger';
    definition.models[0]!.label = '   ';
    const result = appBuilderDefinitionSchema.safeParse(definition);
    expect(result.success).toBe(false);
    const longKey = 'a'.repeat(33);
    const longLabel = '台'.repeat(101);
    expect(
      appBuilderDefinitionSchema.safeParse({
        ...deviceLedger(),
        models: [{ ...deviceLedger().models[0], key: longKey, label: longLabel }],
      }).success,
    ).toBe(false);
  });

  it('requires at least one model on compile and rejects unknown properties', () => {
    const empty = compileAppBuilderDefinition({ schemaVersion: 1, models: [] });
    expect(empty).toEqual({
      ok: false,
      definition: null,
      issues: [{ path: 'models', code: 'empty_models', message: '至少需要定义一个业务模型' }],
    });
    const extra = compileAppBuilderDefinition({ ...deviceLedger(), extra: true });
    expect(extra.ok).toBe(false);
    expect(extra.issues[0]).toMatchObject({ path: '$', code: 'unrecognized_keys' });
  });
});
