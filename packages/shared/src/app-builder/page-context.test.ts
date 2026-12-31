import { describe, expect, it } from 'vitest';
import type { AppBuilderDefinition } from './definition';
import { compileAppBuilderDefinition } from './definition-compiler';
import {
  parseAppBuilderParamValue,
  resolveAppBuilderPageContext,
  resolveAppBuilderParentContext,
} from './page-context';

function relatedListApp(): AppBuilderDefinition {
  return {
    schemaVersion: 2,
    models: [
      {
        key: 'device',
        label: '设备',
        fields: [
          { key: 'name', label: '设备名称', type: 'text', required: true },
          { key: 'status', label: '状态', type: 'enum', options: ['active', 'retired'] },
        ],
        views: [{ key: 'all', label: '全部', columns: ['name', 'status'], filters: ['status'] }],
        policies: [
          {
            role: 'operator',
            scope: 'all',
            operations: ['read', 'create', 'update'],
            readFields: ['name', 'status'],
            writeFields: ['name', 'status'],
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
        views: [
          { key: 'all', label: '全部', columns: ['title', 'device', 'priority'], filters: ['priority'] },
          { key: 'open', label: '待处理', columns: ['title', 'priority'], filters: ['priority'] },
        ],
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
        roles: ['operator'],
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
        roles: ['operator'],
        relatedLists: [
          {
            key: 'tickets',
            label: '关联工单',
            model: 'ticket',
            relationField: 'device',
            viewKey: 'all',
            roles: ['operator'],
            createFormKey: 'ticket_create',
            detailPageKey: 'ticket_detail',
            createSuccess: 'detail',
          },
        ],
      },
      {
        key: 'ticket_detail',
        label: '工单详情',
        component: 'detail',
        model: 'ticket',
        roles: ['operator'],
      },
      {
        key: 'ticket_quick_create',
        label: '快速建单',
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
    navigation: [{ key: 'nav_devices', label: '设备', pageKey: 'device_detail' }],
    home: { defaultPageKey: 'device_detail', roleEntries: [] },
  };
}

describe('app-builder related lists and typed page params', () => {
  it('accepts a detail related list bound to a valid child relation, view, form and detail target', () => {
    const result = compileAppBuilderDefinition(relatedListApp());
    expect(result.ok).toBe(true);
    expect(result.definition?.pages[0]?.relatedLists?.[0]?.relationField).toBe('device');
    expect(result.definition?.pages[2]?.paramBindings?.map((binding) => binding.param)).toEqual([
      'device_id',
      'priority_value',
    ]);
  });

  it('reports related-list reference, direction, role and target issues with stable paths', () => {
    const definition = relatedListApp();
    const detail = definition.pages[0]!;
    const related = detail.relatedLists![0]!;
    related.model = 'missing_child';
    definition.pages.push({
      key: 'device_list',
      label: '设备列表',
      component: 'list',
      model: 'device',
      viewKey: 'all',
      relatedLists: [
        {
          key: 'bad_tickets',
          label: '错误列表',
          model: 'ticket',
          relationField: 'priority',
          viewKey: 'missing_view',
          createFormKey: 'ticket_edit',
          detailPageKey: 'device_detail',
          createSuccess: 'detail',
          roles: ['ghost_role'],
        },
      ],
    });
    const result = compileAppBuilderDefinition(definition);
    expect(result.ok).toBe(false);
    const codes = result.issues.map((issue) => `${issue.path}:${issue.code}`);
    expect(codes).toContain('pages[3].relatedLists:related_list_requires_detail');
    expect(codes).toContain('pages[3].relatedLists[0].roles[0]:unknown_related_list_role');
    expect(codes).toContain('pages[3].relatedLists[0].relationField:related_list_field_not_relation');
    expect(codes).toContain('pages[3].relatedLists[0].viewKey:unknown_related_list_view');
    expect(codes).toContain('pages[3].relatedLists[0].createFormKey:related_list_create_form_type_mismatch');
    expect(codes).toContain('pages[3].relatedLists[0].detailPageKey:related_list_detail_page_model_mismatch');
    expect(codes).toContain('pages[0].relatedLists[0].model:unknown_related_list_model');
  });

  it('rejects wrong relation direction and missing detail target on createSuccess detail', () => {
    const definition = relatedListApp();
    definition.models[1]!.fields[1] = { key: 'device', label: '设备', type: 'relation', targetModel: 'ticket' };
    const related = definition.pages[0]!.relatedLists![0]!;
    related.createSuccess = 'detail';
    related.detailPageKey = undefined;
    related.createFormKey = 'ticket_create';
    const result = compileAppBuilderDefinition(definition);
    expect(result.ok).toBe(false);
    const codes = result.issues.map((issue) => `${issue.path}:${issue.code}`);
    expect(codes).toContain('pages[0].relatedLists[0].relationField:related_list_field_direction_mismatch');
    expect(codes).toContain('pages[0].relatedLists[0].detailPageKey:related_list_detail_page_required');
  });

  it('rejects unused, reserved, unknown and type-mismatched page params', () => {
    const definition = relatedListApp();
    const formPage = definition.pages[2]!;
    formPage.params = [
      { key: 'unused', label: '未使用', type: 'text' },
      { key: 'device_id', label: '设备', type: 'record', model: 'device', required: true },
    ];
    formPage.paramBindings = [
      { param: 'device_id', field: 'priority' },
      { param: 'ghost', field: 'title' },
    ];
    const result = compileAppBuilderDefinition(definition);
    expect(result.ok).toBe(false);
    const codes = result.issues.map((issue) => `${issue.path}:${issue.code}`);
    expect(codes).toContain('pages[2].params[0]:unused_page_param');
    expect(codes).toContain('pages[2].paramBindings[0].field:page_param_field_type_mismatch');
    expect(codes).toContain('pages[2].paramBindings[1].param:unknown_page_param');
  });

  it('restricts parameter bindings to create form pages', () => {
    const definition = relatedListApp();
    definition.pages[2]!.paramBindings = [{ param: 'device_id', field: 'device' }];
    definition.pages[2]!.formKey = 'ticket_edit';
    const result = compileAppBuilderDefinition(definition);
    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.code)).toContain('page_param_binding_requires_create_form');
  });

  it('resolves primary record context separately from parent and form bindings', () => {
    const compiled = compileAppBuilderDefinition(relatedListApp());
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.issues));
    const definition = compiled.definition;
    const deviceDetail = resolveAppBuilderPageContext(definition, definition.pages[0]!);
    expect(deviceDetail).toMatchObject({
      primaryRecord: { key: 'recordId', model: 'device', required: true },
      params: [],
      bindings: [],
      allowsParentContext: false,
    });
    const ticketDetail = resolveAppBuilderPageContext(definition, definition.pages[1]!);
    expect(ticketDetail.primaryRecord).toMatchObject({ model: 'ticket', required: true });
    expect(ticketDetail.allowsParentContext).toBe(true);
    const createPage = resolveAppBuilderPageContext(definition, definition.pages[2]!);
    expect(createPage.primaryRecord).toBeNull();
    expect(createPage.bindings).toHaveLength(2);
    expect(
      resolveAppBuilderParentContext(definition, definition.pages[1]!, {
        parentPageKey: 'device_detail',
        parentRecordId: 5,
        parentRelatedListKey: 'tickets',
      }),
    ).toEqual({ parentPageKey: 'device_detail', parentRecordId: 5, parentRelatedListKey: 'tickets' });
    expect(
      resolveAppBuilderParentContext(definition, definition.pages[1]!, {
        parentPageKey: 'device_detail',
        parentRecordId: 5,
        parentRelatedListKey: 'missing',
      }),
    ).toBeUndefined();
    expect(parseAppBuilderParamValue({ type: 'record' }, '12')).toBe(12);
    expect(parseAppBuilderParamValue({ type: 'record' }, '0')).toBeUndefined();
    expect(parseAppBuilderParamValue({ type: 'enum', options: ['low', 'high'] }, 'urgent')).toBeUndefined();
  });
});
