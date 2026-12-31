import { describe, expect, it } from 'vitest';
import type { AppBuilderDefinition } from '@zenith/shared/app-builder';
import {
  removeForm,
  removeFormFieldReference,
  removeModel,
  removePage,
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
});
