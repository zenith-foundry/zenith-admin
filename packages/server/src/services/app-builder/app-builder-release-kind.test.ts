import { describe, expect, it } from 'vitest';
import type { AppBuilderDefinition } from '@zenith/shared/app-builder';
import {
  appBuilderDraftReleaseKind,
  appBuilderReleaseKind,
  appBuilderStructureFingerprint,
} from './app-builder-release-kind';

function definition(): AppBuilderDefinition {
  return {
    schemaVersion: 2,
    models: [
      {
        key: 'asset',
        label: '设备',
        fields: [
          { key: 'name', label: '名称', type: 'text', required: true },
          { key: 'amount', label: '金额', type: 'integer' },
        ],
        views: [{ key: 'all', label: '全部', columns: ['name'], filters: [] }],
        policies: [
          {
            role: 'operator',
            scope: 'all',
            operations: ['read', 'create', 'update'],
            readFields: ['name', 'amount'],
            writeFields: ['name', 'amount'],
          },
        ],
        actions: [],
      },
    ],
    forms: [],
    pages: [{ key: 'asset_list', label: '设备列表', component: 'list', model: 'asset', viewKey: 'all' }],
    navigation: [],
    home: { defaultPageKey: 'asset_list', roleEntries: [] },
  };
}

describe('app-builder config vs structure release classification', () => {
  it('treats the first release as a structure release', () => {
    expect(appBuilderReleaseKind(definition(), undefined)).toBe('structure');
    expect(appBuilderDraftReleaseKind([], definition())).toBe('structure');
  });

  it('classifies page, form, workbench, action, view, policy and label changes as config releases', () => {
    const previous = definition();
    const next = structuredClone(previous);
    next.models[0]!.label = '设备资产';
    next.models[0]!.fields[0]!.label = '设备名称';
    next.models[0]!.views[0]!.columns = ['name', 'amount'];
    next.models[0]!.policies[0]!.operations.push('approve');
    next.models[0]!.actions.push({
      key: 'archive',
      label: '归档',
      mode: 'immediate',
      inputs: [],
      steps: [{ key: 'archive_main', kind: 'archive', target: { kind: 'main' } }],
    });
    next.forms.push({
      key: 'asset_create',
      label: '新增设备',
      model: 'asset',
      operation: 'create',
      fields: [
        { key: 'name', label: '名称', order: 1, hidden: false, readOnly: false, required: true },
        { key: 'amount', label: '金额', order: 2, hidden: false, readOnly: false, required: false },
      ],
    });
    next.pages.push({
      key: 'home',
      label: '工作台',
      component: 'workbench',
      workbench: {
        widgets: [
          { key: 'count_assets', title: '设备数', kind: 'metric', model: 'asset', aggregation: 'count' },
          {
            key: 'amount_chart',
            title: '金额图表',
            kind: 'chart',
            model: 'asset',
            chartType: 'bar',
            groupBy: 'name',
            aggregation: 'sum',
            field: 'amount',
          },
          { key: 'todos', title: '待办', kind: 'todos' },
        ],
      },
    });
    next.navigation.push({ key: 'nav_home', label: '工作台', pageKey: 'home' });
    expect(appBuilderStructureFingerprint(previous.models)).toBe(appBuilderStructureFingerprint(next.models));
    expect(appBuilderReleaseKind(next, previous)).toBe('config');
    expect(appBuilderDraftReleaseKind(previous.models, next)).toBe('config');
  });

  it('classifies model or field physical changes as structure releases', () => {
    const previous = definition();
    const newField = structuredClone(previous);
    newField.models[0]!.fields.push({ key: 'remark', label: '备注', type: 'text' });
    expect(appBuilderReleaseKind(newField, previous)).toBe('structure');

    const changedType = structuredClone(previous);
    changedType.models[0]!.fields[1]!.type = 'decimal';
    expect(appBuilderReleaseKind(changedType, previous)).toBe('structure');

    const changedUnique = structuredClone(previous);
    changedUnique.models[0]!.fields[0]!.unique = true;
    expect(appBuilderReleaseKind(changedUnique, previous)).toBe('structure');

    const newModel = structuredClone(previous);
    newModel.models.push({
      key: 'vendor',
      label: '供应商',
      fields: [{ key: 'title', label: '名称', type: 'text' }],
      views: [],
      policies: [],
      actions: [],
    });
    expect(appBuilderReleaseKind(newModel, previous)).toBe('structure');
  });
});
