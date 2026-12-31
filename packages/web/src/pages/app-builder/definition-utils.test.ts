import { describe, expect, it } from 'vitest';
import type { AppBuilderDefinition } from '@zenith/shared/app-builder';
import { parseAppBuilderPackageText } from './package-utils';
import {
  removeForm,
  removeFormFieldReference,
  removeModel,
  removePage,
  removeModelField,
  renameFormFieldReference,
  renameModelKey,
  renamePageKey,
} from './definition-utils';

function definition(): AppBuilderDefinition {
  return {
    schemaVersion: 2,
    models: [
      {
        key: 'device',
        label: '设备',
        fields: [{ key: 'name', label: '名称', type: 'text', required: true }],
        views: [{ key: 'all', label: '全部', columns: ['name'], filters: [] }],
        policies: [],
        actions: [],
      },
      {
        key: 'ticket',
        label: '工单',
        fields: [
          { key: 'title', label: '标题', type: 'text', required: true },
          { key: 'device', label: '设备', type: 'relation', targetModel: 'device', required: true },
        ],
        views: [{ key: 'all', label: '全部', columns: ['title', 'device'], filters: [] }],
        policies: [],
        actions: [],
      },
    ],
    forms: [
      {
        key: 'ticket_create',
        label: '新增工单',
        model: 'ticket',
        operation: 'create',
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
      },
      {
        key: 'ticket_quick',
        label: '快速建单',
        component: 'form',
        model: 'ticket',
        formKey: 'ticket_create',
        params: [{ key: 'device_id', label: '设备', type: 'record', model: 'device', required: true }],
        paramBindings: [{ param: 'device_id', field: 'device' }],
      },
    ],
    navigation: [],
    home: { defaultPageKey: 'device_detail', roleEntries: [] },
  };
}

describe('app-builder definition reference synchronization', () => {
  it('renames model, field and page references in related lists and bindings', () => {
    let def = definition();
    def = renameModelKey(def, 1, 'work_order');
    expect(def.pages[0]!.relatedLists![0]!.model).toBe('work_order');
    def = renameFormFieldReference(def, 'work_order', 'device', 'asset');
    expect(def.pages[0]!.relatedLists![0]!.relationField).toBe('asset');
    expect(def.pages[2]!.paramBindings![0]!.field).toBe('asset');
    def = renamePageKey(def, 1, 'work_order_detail');
    expect(def.pages[0]!.relatedLists![0]!.detailPageKey).toBe('work_order_detail');
  });

  it('cleans related list, binding and parameter references on delete', () => {
    const removedField = removeFormFieldReference(definition(), 'ticket', 'device');
    expect(removedField.pages[0]!.relatedLists).toBeUndefined();
    expect(removedField.pages[2]!.paramBindings).toBeUndefined();
    expect(removedField.pages[2]!.params).toBeUndefined();

    const removedPage = removePage(definition(), 1);
    expect(removedPage.pages[0]!.relatedLists![0]!.detailPageKey).toBeUndefined();
    expect(removedPage.pages[0]!.relatedLists![0]!.createSuccess).toBeUndefined();

    const removedForm = removeForm(definition(), 0);
    expect(removedForm.pages[0]!.relatedLists![0]!.createFormKey).toBeUndefined();
    expect(removedForm.pages[0]!.relatedLists![0]!.createSuccess).toBeUndefined();

    const removedModel = removeModel(definition(), 1);
    expect(removedModel.pages[0]!.relatedLists).toBeUndefined();
  });

  it('cleans and renames workbench metric and chart references when models or fields change', () => {
    const withWorkbench = definition();
    withWorkbench.pages.push({
      key: 'home',
      label: '工作台',
      component: 'workbench',
      workbench: {
        widgets: [
          { key: 'count_devices', title: '设备数', kind: 'metric', model: 'device', aggregation: 'count' },
          {
            key: 'amount_chart',
            title: '设备图表',
            kind: 'chart',
            model: 'device',
            chartType: 'bar',
            groupBy: 'name',
            aggregation: 'sum',
            field: 'name',
          },
          { key: 'todos', title: '待办', kind: 'todos' },
        ],
      },
    });
    const renamed = renameModelKey(withWorkbench, 0, 'asset');
    expect(renamed.pages[3]!.workbench!.widgets[0]).toMatchObject({ model: 'asset' });
    const renamedField = renameFormFieldReference(withWorkbench, 'device', 'name', 'title');
    expect(renamedField.pages[3]!.workbench!.widgets[1]).toMatchObject({
      kind: 'chart',
      field: 'title',
      groupBy: 'title',
    });
    const nextModel = removeModelField(withWorkbench.models[0]!, 0);
    const nextDefinition = {
      ...withWorkbench,
      models: withWorkbench.models.map((model, index) => (index === 0 ? nextModel : model)),
    };
    const removed = removeFormFieldReference(nextDefinition, 'device', 'name');
    expect(removed.pages[3]!.workbench!.widgets.map((widget) => widget.key)).toEqual(['count_devices', 'todos']);
    const removedModel = removeModel(withWorkbench, 1);
    expect(
      removedModel.pages.find((page) => page.key === 'home')!.workbench!.widgets.map((widget) => widget.key),
    ).toEqual(['count_devices', 'amount_chart', 'todos']);
    const removedParentModel = removeModel(withWorkbench, 0);
    expect(
      removedParentModel.pages.find((page) => page.key === 'home')!.workbench!.widgets.map((widget) => widget.key),
    ).toEqual(['todos']);
  });

  it('accepts package V2 and rejects legacy package versions with business guidance', () => {
    const def = definition();
    const pkg = {
      format: 'zenith-app-builder',
      version: 2,
      key: 'device_app',
      name: '设备应用',
      definition: def,
      release: { version: 1, checksum: 'a'.repeat(64) },
    };
    const accepted = parseAppBuilderPackageText(JSON.stringify(pkg));
    expect(accepted.ok).toBe(true);
    const legacy = parseAppBuilderPackageText(JSON.stringify({ ...pkg, version: 1 }));
    expect(legacy.ok).toBe(false);
    if (!legacy.ok) expect(legacy.message).toContain('应用包 V2');
  });
});
