import { describe, expect, it } from 'vitest';
import { appBuilderPackageSchema } from './validation';
import { compileAppBuilderDefinition } from './definition-compiler';
import type { AppBuilderDefinition } from './definition';

function workbenchDefinition(): AppBuilderDefinition {
  return {
    schemaVersion: 2,
    models: [
      {
        key: 'asset',
        label: '设备',
        fields: [
          { key: 'name', label: '名称', type: 'text', required: true },
          { key: 'amount', label: '金额', type: 'integer' },
          { key: 'status', label: '状态', type: 'enum', options: ['active', 'idle'] },
        ],
        views: [{ key: 'all', label: '全部', columns: ['name', 'amount', 'status'], filters: ['status'] }],
        policies: [
          {
            role: 'operator',
            scope: 'all',
            operations: ['read', 'create', 'update', 'approve'],
            readFields: ['name', 'amount', 'status'],
            writeFields: ['name', 'amount', 'status'],
          },
        ],
        actions: [],
      },
    ],
    forms: [],
    pages: [
      {
        key: 'home_workbench',
        label: '工作台',
        component: 'workbench',
        workbench: {
          widgets: [
            {
              key: 'count_assets',
              title: '设备总数',
              kind: 'metric',
              width: 'half',
              model: 'asset',
              viewKey: 'all',
              aggregation: 'count',
            },
            {
              key: 'amount_sum',
              title: '金额合计',
              kind: 'metric',
              model: 'asset',
              aggregation: 'sum',
              field: 'amount',
            },
            {
              key: 'status_chart',
              title: '状态分布',
              kind: 'chart',
              width: 'full',
              model: 'asset',
              chartType: 'bar',
              groupBy: 'status',
              aggregation: 'sum',
              field: 'amount',
            },
            { key: 'my_todos', title: '我的待办', kind: 'todos', width: 'full', source: 'all' },
          ],
        },
      },
      {
        key: 'asset_list',
        label: '设备列表',
        component: 'list',
        model: 'asset',
        viewKey: 'all',
      },
    ],
    navigation: [{ key: 'nav_home', label: '工作台', pageKey: 'home_workbench' }],
    home: { defaultPageKey: 'home_workbench', roleEntries: [] },
  };
}

function codes(definition: unknown): string[] {
  const result = compileAppBuilderDefinition(definition);
  return result.ok ? [] : result.issues.map((issue) => issue.code);
}

describe('app-builder workbench definition validation', () => {
  it('compiles a workbench page without a single model binding and preserves widget order', () => {
    const result = compileAppBuilderDefinition(workbenchDefinition());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const page = result.definition.pages.find((item) => item.key === 'home_workbench');
    expect(page?.component).toBe('workbench');
    expect(page?.model).toBeUndefined();
    expect(page?.workbench?.widgets.map((widget) => widget.key)).toEqual([
      'count_assets',
      'amount_sum',
      'status_chart',
      'my_todos',
    ]);
  });

  it('rejects workbench model bindings, unknown references and unsupported aggregations', () => {
    const bound = workbenchDefinition();
    bound.pages[0]!.model = 'asset';
    expect(codes(bound)).toContain('workbench_model_not_allowed');

    const unknown = workbenchDefinition();
    const widgets = unknown.pages[0]!.workbench!.widgets;
    widgets[0] = {
      key: 'my_todos',
      title: '设备总数',
      kind: 'metric',
      width: 'half',
      model: 'missing',
      aggregation: 'count',
    };
    const sumWidget = widgets[1]!;
    if (sumWidget.kind === 'metric') sumWidget.field = 'name';
    const chart = widgets[2]!;
    if (chart.kind === 'chart') chart.groupBy = 'missing_group';
    const issueCodes = codes(unknown);
    expect(issueCodes).toContain('unknown_workbench_model');
    expect(issueCodes).toContain('workbench_numeric_field_required');
    expect(issueCodes).toContain('unknown_workbench_group_field');
    expect(issueCodes).toContain('duplicate_workbench_widget');
  });

  it('rejects count with a field, sum without a field and workbench config on a normal page', () => {
    const definition = workbenchDefinition();
    const widgets = definition.pages[0]!.workbench!.widgets;
    widgets[0] = {
      key: 'count_assets',
      title: '设备总数',
      kind: 'metric',
      width: 'half',
      model: 'asset',
      aggregation: 'count',
      field: 'amount',
    };
    widgets[1] = {
      key: 'amount_sum',
      title: '金额合计',
      kind: 'metric',
      model: 'asset',
      aggregation: 'sum',
    };
    definition.pages[1] = {
      ...definition.pages[1]!,
      workbench: { widgets: [] },
    };
    const issueCodes = codes(definition);
    expect(issueCodes).toContain('workbench_field_not_allowed');
    expect(issueCodes).toContain('workbench_numeric_field_required');
    expect(issueCodes).toContain('workbench_config_not_allowed');
  });

  it('requires a model for list/detail/form pages', () => {
    const definition = workbenchDefinition();
    definition.pages[1] = { key: 'asset_list', label: '设备列表', component: 'list' };
    expect(codes(definition)).toContain('page_model_required');
  });
});

describe('app-builder package V2 validation', () => {
  it('accepts a V2 package carrying the full definition including workbench', () => {
    const definition = workbenchDefinition();
    const parsed = appBuilderPackageSchema.safeParse({
      format: 'zenith-app-builder',
      version: 2,
      key: 'asset_app',
      name: '设备应用',
      definition,
      release: { version: 1, checksum: 'a'.repeat(64) },
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects legacy V1 packages and packages without source release metadata', () => {
    const definition = workbenchDefinition();
    const legacy = appBuilderPackageSchema.safeParse({
      format: 'zenith-app-builder',
      version: 1,
      key: 'asset_app',
      name: '设备应用',
      definition,
      release: { version: 1, checksum: 'a'.repeat(64) },
    });
    expect(legacy.success).toBe(false);
    const missingRelease = appBuilderPackageSchema.safeParse({
      format: 'zenith-app-builder',
      version: 2,
      key: 'asset_app',
      name: '设备应用',
      definition,
    });
    expect(missingRelease.success).toBe(false);
  });
});
