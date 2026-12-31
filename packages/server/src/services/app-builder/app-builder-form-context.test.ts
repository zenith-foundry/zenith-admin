import { describe, expect, it } from 'vitest';
import { compileAppBuilderDefinition, type AppBuilderDefinition } from '@zenith/shared/app-builder';
import { planAppBuilderFormSubmission } from './app-builder-form-rules';

function contextApp(): AppBuilderDefinition {
  return {
    schemaVersion: 2,
    models: [
      {
        key: 'device',
        label: '设备',
        fields: [{ key: 'name', label: '设备名称', type: 'text', required: true }],
        views: [{ key: 'all', label: '全部', columns: ['name'], filters: [] }],
        policies: [
          {
            role: 'operator',
            scope: 'all',
            operations: ['read', 'create', 'update'],
            readFields: ['name'],
            writeFields: ['name'],
          },
        ],
        actions: [],
      },
      {
        key: 'ticket',
        label: '工单',
        fields: [
          { key: 'title', label: '标题', type: 'text', required: true },
          { key: 'device', label: '设备', type: 'relation', targetModel: 'device', required: true },
          { key: 'priority', label: '优先级', type: 'enum', options: ['low', 'high'] },
        ],
        views: [{ key: 'all', label: '全部', columns: ['title', 'device', 'priority'], filters: ['priority'] }],
        policies: [
          {
            role: 'operator',
            scope: 'all',
            operations: ['read', 'create', 'update'],
            readFields: ['title', 'device', 'priority'],
            writeFields: ['title', 'device', 'priority'],
          },
        ],
        actions: [],
      },
    ],
    forms: [
      {
        key: 'ticket_create',
        label: '新增工单',
        model: 'ticket',
        operation: 'create',
        fields: [
          { key: 'title', label: '标题', order: 1, hidden: false, readOnly: false, required: true },
          { key: 'priority', label: '优先级', order: 2, hidden: false, readOnly: false, required: false },
        ],
      },
      {
        key: 'ticket_edit',
        label: '编辑工单',
        model: 'ticket',
        operation: 'edit',
        fields: [{ key: 'title', label: '标题', order: 1, hidden: false, readOnly: false, required: true }],
      },
    ],
    pages: [
      {
        key: 'device_detail',
        label: '设备详情',
        component: 'detail',
        model: 'device',
        relatedLists: [
          {
            key: 'tickets',
            label: '关联工单',
            model: 'ticket',
            relationField: 'device',
            viewKey: 'all',
            roles: ['operator'],
            createFormKey: 'ticket_create',
          },
        ],
      },
      {
        key: 'ticket_detail',
        label: '工单详情',
        component: 'detail',
        model: 'ticket',
      },
      {
        key: 'ticket_create_page',
        label: '从参数建单',
        component: 'form',
        model: 'ticket',
        formKey: 'ticket_create',
        params: [
          { key: 'device_id', label: '设备', type: 'record', model: 'device', required: true },
          { key: 'priority_value', label: '优先级', type: 'enum', options: ['low', 'high'] },
        ],
        paramBindings: [
          { param: 'device_id', field: 'device' },
          { param: 'priority_value', field: 'priority' },
        ],
      },
    ],
    navigation: [],
    home: { defaultPageKey: 'device_detail', roleEntries: [] },
  };
}

function definition(): AppBuilderDefinition {
  const result = compileAppBuilderDefinition(contextApp());
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  return result.definition;
}

describe('app-builder contextual form submission rules', () => {
  const def = definition();

  it('injects the related parent relation field and rejects forged bound values', () => {
    const plan = planAppBuilderFormSubmission({
      definition: def,
      formKey: 'ticket_create',
      pageKey: 'device_detail',
      actorRoles: ['operator'],
      context: { kind: 'related_parent', relatedListKey: 'tickets', parentRecordId: 7 },
      values: { title: '打印机故障' },
    });
    expect(plan.values).toEqual({ title: '打印机故障', device: 7 });
    expect(plan.contextRecordChecks).toEqual([
      { kind: 'related_parent', modelKey: 'device', recordId: 7, label: '父记录「设备详情」' },
    ]);
    expect(() =>
      planAppBuilderFormSubmission({
        definition: def,
        formKey: 'ticket_create',
        pageKey: 'device_detail',
        actorRoles: ['operator'],
        context: { kind: 'related_parent', relatedListKey: 'tickets', parentRecordId: 7 },
        values: { title: '打印机故障', device: 8 },
      }),
    ).toThrow(/自动绑定/);
    expect(() =>
      planAppBuilderFormSubmission({
        definition: def,
        formKey: 'ticket_create',
        pageKey: 'device_detail',
        actorRoles: ['operator'],
        context: { kind: 'related_parent', relatedListKey: 'missing', parentRecordId: 7 },
        values: { title: '打印机故障' },
      }),
    ).toThrow(/未配置关联列表/);
  });

  it('rejects role-restricted related lists and non-create forms with context', () => {
    expect(() =>
      planAppBuilderFormSubmission({
        definition: def,
        formKey: 'ticket_create',
        pageKey: 'device_detail',
        actorRoles: ['viewer'],
        context: { kind: 'related_parent', relatedListKey: 'tickets', parentRecordId: 7 },
        values: { title: '打印机故障' },
      }),
    ).toThrow(/无权/);
    expect(() =>
      planAppBuilderFormSubmission({
        definition: def,
        formKey: 'ticket_edit',
        pageKey: 'ticket_detail',
        actorRoles: ['operator'],
        recordId: 1,
        expectedRevision: 1,
        context: { kind: 'page_params', params: {} },
        values: { title: '新标题' },
      }),
    ).toThrow(/只支持新增表单/);
  });

  it('binds typed page params and rejects undeclared, invalid or forged values', () => {
    const plan = planAppBuilderFormSubmission({
      definition: def,
      formKey: 'ticket_create',
      pageKey: 'ticket_create_page',
      actorRoles: ['operator'],
      context: { kind: 'page_params', params: { device_id: 9, priority_value: 'high' } },
      values: { title: '巡检异常' },
    });
    expect(plan.values).toEqual({ title: '巡检异常', device: 9, priority: 'high' });
    expect(plan.contextRecordChecks).toEqual([
      { kind: 'page_param', modelKey: 'device', recordId: 9, label: '页面参数「设备」关联记录' },
    ]);
    expect(() =>
      planAppBuilderFormSubmission({
        definition: def,
        formKey: 'ticket_create',
        pageKey: 'ticket_create_page',
        actorRoles: ['operator'],
        values: { title: '巡检异常' },
      }),
    ).toThrow(/必须提供上下文/);
    expect(() =>
      planAppBuilderFormSubmission({
        definition: def,
        formKey: 'ticket_create',
        pageKey: 'ticket_create_page',
        actorRoles: ['operator'],
        context: { kind: 'page_params', params: { device_id: 9, priority_value: 'high' } },
        values: { title: '巡检异常', device: 10 },
      }),
    ).toThrow(/自动绑定/);
    expect(() =>
      planAppBuilderFormSubmission({
        definition: def,
        formKey: 'ticket_create',
        pageKey: 'ticket_create_page',
        actorRoles: ['operator'],
        context: { kind: 'page_params', params: { ghost: 'x' } },
        values: { title: '巡检异常' },
      }),
    ).toThrow(/未声明/);
    expect(() =>
      planAppBuilderFormSubmission({
        definition: def,
        formKey: 'ticket_create',
        pageKey: 'ticket_create_page',
        actorRoles: ['operator'],
        context: { kind: 'page_params', params: { device_id: 9, priority_value: 'urgent' } },
        values: { title: '巡检异常' },
      }),
    ).toThrow(/格式不正确/);
    expect(() =>
      planAppBuilderFormSubmission({
        definition: def,
        formKey: 'ticket_create',
        pageKey: 'ticket_create_page',
        actorRoles: ['operator'],
        context: { kind: 'page_params', params: { priority_value: 'high' } },
        values: { title: '巡检异常' },
      }),
    ).toThrow(/缺少必填页面参数/);
  });
});
