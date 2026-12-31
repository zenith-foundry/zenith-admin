import { describe, expect, it } from 'vitest';
import { appBuilderDefinitionSchema, type AppBuilderDefinition } from './definition';
import { compileAppBuilderDefinition } from './definition-compiler';

function deviceLedger(): AppBuilderDefinition {
  return {
    schemaVersion: 2,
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
            mode: 'ledger',
            inputs: [{ key: 'reason', label: '报废原因', type: 'text', required: true }],
            steps: [
              {
                key: 'update_status',
                kind: 'update',
                target: { kind: 'main' },
                values: { status: { kind: 'literal', value: 'scrapped' } },
              },
            ],
          },
          {
            key: 'archive_device',
            label: '归档',
            mode: 'immediate',
            inputs: [],
            steps: [{ key: 'archive_main', kind: 'archive', target: { kind: 'main' } }],
          },
        ],
      },
    ],
    forms: [
      {
        key: 'device_create',
        label: '新建设备',
        model: 'device',
        operation: 'create',
        fields: [
          {
            key: 'asset_no',
            label: '资产编号',
            order: 1,
            group: '基本信息',
            hidden: false,
            readOnly: false,
            required: true,
          },
          {
            key: 'status',
            label: '初始状态',
            order: 2,
            group: '基本信息',
            hidden: false,
            readOnly: false,
            required: true,
            defaultValue: 'idle',
          },
        ],
      },
      {
        key: 'device_edit',
        label: '编辑设备',
        model: 'device',
        operation: 'edit',
        fields: [
          {
            key: 'asset_no',
            label: '资产编号',
            order: 1,
            hidden: false,
            readOnly: true,
            required: true,
          },
          { key: 'price', label: '原值', order: 2, hidden: false, readOnly: false, required: false },
        ],
      },
      {
        key: 'device_scrap',
        label: '报废设备',
        model: 'device',
        operation: 'action',
        actionKey: 'scrap',
        roles: ['asset_admin'],
        fields: [
          {
            key: 'reason',
            label: '报废原因',
            order: 1,
            hidden: false,
            readOnly: false,
            required: true,
          },
        ],
      },
    ],
    pages: [
      {
        key: 'device_list',
        label: '设备列表',
        component: 'list',
        model: 'device',
        viewKey: 'active_devices',
        createFormKey: 'device_create',
        editFormKey: 'device_edit',
        actionFormKeys: ['device_scrap'],
        detailPageKey: 'device_detail',
      },
      {
        key: 'device_detail',
        label: '设备详情',
        component: 'detail',
        model: 'device',
        formKey: 'device_edit',
        editFormKey: 'device_edit',
        actionFormKeys: ['device_scrap'],
        roles: ['asset_admin', 'asset_viewer'],
      },
      {
        key: 'device_quick_create',
        label: '快速登记',
        component: 'form',
        model: 'device',
        formKey: 'device_create',
      },
    ],
    navigation: [
      { key: 'nav_devices', label: '设备台账', pageKey: 'device_list' },
      { key: 'nav_admin_home', label: '管理首页', pageKey: 'device_list', roles: ['asset_admin'] },
    ],
    home: {
      defaultPageKey: 'device_list',
      roleEntries: [{ role: 'asset_viewer', pageKey: 'device_detail' }],
    },
  };
}

describe('compileAppBuilderDefinition', () => {
  it('accepts an app-level definition with forms, pages, navigation and role home entries', () => {
    const result = compileAppBuilderDefinition(deviceLedger());
    expect(result.ok).toBe(true);
    expect(result.definition?.models[0]?.fields.map((field) => field.key)).toEqual([
      'asset_no',
      'price',
      'status',
      'parent',
    ]);
    expect(result.definition?.forms.filter((form) => form.model === 'device')).toHaveLength(3);
    expect(result.definition?.pages.map((page) => page.component)).toEqual(['list', 'detail', 'form']);
    expect(result.issues).toEqual([]);
  });

  it('allows multiple forms bound to the same model', () => {
    const definition = deviceLedger();
    definition.forms.push({
      key: 'device_light_edit',
      label: '轻量编辑',
      model: 'device',
      operation: 'edit',
      fields: [
        { key: 'price', label: '原值', order: 1, hidden: false, readOnly: false, required: false, defaultValue: 100 },
      ],
    });
    expect(compileAppBuilderDefinition(definition).ok).toBe(true);
  });

  it('does not impose relation cycle restrictions', () => {
    const definition: AppBuilderDefinition = {
      schemaVersion: 2,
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
      forms: [],
      pages: [{ key: 'device_list', label: '设备', component: 'list', model: 'device', viewKey: 'missing' }],
      navigation: [],
      home: { defaultPageKey: 'device_list', roleEntries: [] },
    };
    expect(compileAppBuilderDefinition(definition).ok).toBe(false);
    definition.pages[0] = {
      key: 'device_form',
      label: '设备',
      component: 'detail',
      model: 'device',
    };
    definition.home = { defaultPageKey: 'device_form', roleEntries: [] };
    expect(compileAppBuilderDefinition(definition).ok).toBe(true);
  });

  it('reports model cross-reference and type-specific issues in stable document order', () => {
    const definition = deviceLedger();
    const model = definition.models[0]!;
    model.fields[2]!.options = [];
    model.fields[3]!.targetModel = 'missing';
    model.views[0]!.columns = ['asset_no', 'ghost', 'ghost'];
    model.views[0]!.sort = { field: 'nope', direction: 'asc' };
    model.policies[0]!.readFields = ['asset_no', 'hidden'];
    model.policies[0]!.role = 'asset_viewer';
    const scrapStep = model.actions[0]!.steps[0]!;
    if (scrapStep.kind === 'update') {
      (scrapStep.values as Record<string, unknown>)['missing_field'] = { kind: 'literal', value: 1 };
    }
    const archiveStep = model.actions[1]!.steps[0]!;
    if (archiveStep.kind === 'archive') {
      archiveStep.target = { kind: 'input', key: 'ghost' };
    }
    definition.forms[0]!.fields[1]!.defaultValue = undefined;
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
      'models[0].actions[0].steps[0].values.status:action_step_value_type_mismatch',
      'models[0].actions[0].steps[0].values.missing_field:unknown_action_step_field',
      'models[0].actions[1].steps[0].target.key:unknown_action_step_input',
    ]);
  });

  it('rejects malformed app-level references with stable paths and codes', () => {
    const definition = deviceLedger();
    definition.forms[0]!.model = 'missing_model';
    definition.forms[1]!.fields.push({
      key: 'ghost',
      label: '幽灵',
      order: 9,
      hidden: false,
      readOnly: false,
      required: false,
    });
    definition.forms[1]!.fields[1]!.defaultValue = 'not_decimal';
    definition.forms[2]!.actionKey = 'missing_action';
    definition.forms.push({
      key: 'device_scrap_bad',
      label: '报废非法输入',
      model: 'device',
      operation: 'action',
      actionKey: 'scrap',
      fields: [{ key: 'price', label: '价格', order: 1, hidden: false, readOnly: false, required: false }],
    });
    definition.pages[0]!.viewKey = 'missing_view';
    definition.pages[0]!.createFormKey = 'device_edit';
    definition.pages[0]!.detailPageKey = 'missing_detail';
    definition.pages[1]!.editFormKey = 'device_create';
    definition.pages[2]!.formKey = 'missing_form';
    definition.navigation[0]!.pageKey = 'missing_page';
    definition.home!.defaultPageKey = 'missing_home';
    definition.home!.roleEntries[0]!.pageKey = 'missing_role_page';
    const result = compileAppBuilderDefinition(definition);
    expect(result.ok).toBe(false);
    const codes = result.issues.map((issue) => `${issue.path}:${issue.code}`);
    expect(codes).toContain('forms[0].model:unknown_form_model');
    expect(codes).toContain('forms[1].fields[1].defaultValue:invalid_form_default_value');
    expect(codes).toContain('forms[1].fields[2].key:unknown_form_field');
    expect(codes).toContain('forms[2].actionKey:unknown_form_action');
    expect(codes).toContain('forms[3].fields[0].key:unknown_form_action_input');
    expect(codes).toContain('forms[3].fields:action_form_missing_input');
    expect(codes).toContain('pages[0].viewKey:unknown_page_view');
    expect(codes).toContain('pages[0].createFormKey:page_form_operation_mismatch');
    expect(codes).toContain('pages[0].detailPageKey:unknown_detail_page');
    expect(codes).toContain('pages[1].editFormKey:page_form_operation_mismatch');
    expect(codes).toContain('pages[2].formKey:unknown_page_form');
    expect(codes).toContain('navigation[0].pageKey:unknown_navigation_page');
    expect(codes).toContain('home.defaultPageKey:unknown_home_page');
    expect(codes).toContain('home.roleEntries[0].pageKey:unknown_role_home_page');
  });

  it('rejects duplicate keys and malformed field contract combinations', () => {
    const definition = deviceLedger();
    definition.models.push(structuredClone(definition.models[0]!));
    const fields = definition.models[0]!.fields;
    fields[0]!.key = 'price';
    fields[1]!.options = ['legacy'];
    fields[1]!.targetModel = 'device';
    definition.forms.push(structuredClone(definition.forms[0]!));
    definition.pages.push(structuredClone(definition.pages[0]!));
    definition.navigation.push(structuredClone(definition.navigation[0]!));
    const result = compileAppBuilderDefinition(definition);
    expect(result.ok).toBe(false);
    const codes = result.issues.map((issue) => issue.code);
    expect(codes).toContain('duplicate_model_key');
    expect(codes).toContain('duplicate_field_key');
    expect(codes).toContain('enum_options_not_allowed');
    expect(codes).toContain('relation_target_not_allowed');
    expect(codes).toContain('duplicate_form_key');
    expect(codes).toContain('duplicate_page_key');
    expect(codes).toContain('duplicate_navigation_key');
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

  it('requires at least one model and one page on compile and rejects unknown properties', () => {
    const empty = compileAppBuilderDefinition({
      schemaVersion: 2,
      models: [],
      forms: [],
      pages: [],
      navigation: [],
      home: { defaultPageKey: 'home', roleEntries: [] },
    });
    expect(empty).toEqual({
      ok: false,
      definition: null,
      issues: [{ path: 'models', code: 'empty_models', message: '至少需要定义一个业务模型' }],
    });
    const noPages = deviceLedger();
    noPages.pages = [];
    noPages.navigation = [];
    noPages.home = { defaultPageKey: 'device_list', roleEntries: [] };
    const noPagesResult = compileAppBuilderDefinition(noPages);
    expect(noPagesResult.ok).toBe(false);
    if (noPagesResult.ok) throw new Error('expected invalid');
    expect(noPagesResult.issues.map((issue) => issue.code)).toContain('empty_pages');
    const extra = compileAppBuilderDefinition({ ...deviceLedger(), extra: true });
    expect(extra.ok).toBe(false);
    expect(extra.issues[0]).toMatchObject({ path: '$', code: 'unrecognized_keys' });
  });
});
