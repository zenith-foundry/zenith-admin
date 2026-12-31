import { describe, expect, it } from 'vitest';
import { compileAppBuilderDefinition, type AppBuilderDefinition } from '@zenith/shared/app-builder';
import { compileAppBuilderManifest } from './app-builder-compiler';
import { buildAppBuilderRuntimeConfig } from './app-builder-runtime-view';

function definition(): AppBuilderDefinition {
  const input: AppBuilderDefinition = {
    schemaVersion: 2,
    models: [
      {
        key: 'asset',
        label: '设备',
        fields: [
          { key: 'name', label: '名称', type: 'text', required: true },
          { key: 'amount', label: '金额', type: 'integer' },
          { key: 'secret', label: '机密金额', type: 'integer' },
          { key: 'status', label: '状态', type: 'enum', options: ['active', 'idle'] },
        ],
        views: [{ key: 'main', label: '全部', columns: ['name', 'amount', 'secret', 'status'], filters: [] }],
        policies: [
          {
            role: 'editor',
            scope: 'all',
            operations: ['read', 'create', 'update', 'approve'],
            readFields: ['name', 'amount', 'secret', 'status'],
            writeFields: ['name', 'amount', 'secret', 'status'],
          },
          {
            role: 'viewer',
            scope: 'all',
            operations: ['read'],
            readFields: ['name', 'status'],
            writeFields: [],
          },
        ],
        actions: [],
      },
      {
        key: 'vendor',
        label: '供应商',
        fields: [{ key: 'title', label: '名称', type: 'text' }],
        views: [{ key: 'main', label: '全部', columns: ['title'], filters: [] }],
        policies: [
          {
            role: 'editor',
            scope: 'all',
            operations: ['read'],
            readFields: ['title'],
            writeFields: [],
          },
        ],
        actions: [],
      },
    ],
    forms: [],
    pages: [
      {
        key: 'home',
        label: '工作台',
        component: 'workbench',
        workbench: {
          widgets: [
            { key: 'count_name', title: '设备数', kind: 'metric', model: 'asset', aggregation: 'count' },
            {
              key: 'sum_amount',
              title: '金额合计',
              kind: 'metric',
              model: 'asset',
              aggregation: 'sum',
              field: 'amount',
            },
            {
              key: 'sum_secret',
              title: '机密合计',
              kind: 'metric',
              model: 'asset',
              aggregation: 'sum',
              field: 'secret',
            },
            {
              key: 'chart_amount',
              title: '金额图表',
              kind: 'chart',
              model: 'asset',
              chartType: 'bar',
              groupBy: 'status',
              aggregation: 'sum',
              field: 'amount',
            },
            {
              key: 'chart_count',
              title: '数量图表',
              kind: 'chart',
              model: 'asset',
              chartType: 'pie',
              groupBy: 'status',
              aggregation: 'count',
            },
            {
              key: 'sum_secret_missing',
              title: '不可见模型',
              kind: 'metric',
              model: 'vendor',
              aggregation: 'count',
            },
            { key: 'todos', title: '待办', kind: 'todos', source: 'all' },
          ],
        },
      },
    ],
    navigation: [{ key: 'nav_home', label: '工作台', pageKey: 'home' }],
    home: { defaultPageKey: 'home', roleEntries: [] },
  };
  const compiled = compileAppBuilderDefinition(input);
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.issues));
  return compiled.definition;
}

const def = definition();
const manifest = compileAppBuilderManifest(12, def);
const base = { appId: 12, appName: '设备应用', version: 1, definition: def, manifest };

describe('workbench runtime permission trimming', () => {
  it('keeps all widgets for a role that can read every referenced model and field', () => {
    const runtime = buildAppBuilderRuntimeConfig({ ...base, actor: { userId: 1, roles: ['editor'] } });
    const page = runtime.pages.find((item) => item.key === 'home');
    expect(page?.component).toBe('workbench');
    expect(page?.workbench?.widgets.map((widget) => widget.key)).toEqual([
      'count_name',
      'sum_amount',
      'sum_secret',
      'chart_amount',
      'chart_count',
      'sum_secret_missing',
      'todos',
    ]);
  });

  it('drops metrics and charts that reference hidden fields or unreadable models while keeping todos', () => {
    const runtime = buildAppBuilderRuntimeConfig({ ...base, actor: { userId: 2, roles: ['viewer'] } });
    const page = runtime.pages.find((item) => item.key === 'home');
    expect(page?.workbench?.widgets.map((widget) => widget.key)).toEqual(['count_name', 'chart_count', 'todos']);
  });

  it('hides the workbench page entirely when no model policy matches', () => {
    const runtime = buildAppBuilderRuntimeConfig({ ...base, actor: { userId: 3, roles: ['guest'] } });
    expect(runtime.pages).toEqual([]);
    expect(runtime.homePageKey).toBeNull();
    expect(runtime.models).toEqual([]);
  });
});
