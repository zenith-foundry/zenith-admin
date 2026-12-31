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
        label: '资产',
        fields: [
          { key: 'name', label: '名称', type: 'text', required: true },
          { key: 'secret', label: '机密', type: 'text' },
          { key: 'status', label: '状态', type: 'enum', options: ['active', 'closed'], required: true },
          { key: 'owner', label: '负责人', type: 'relation', targetModel: 'person' },
        ],
        views: [
          {
            key: 'main',
            label: '全部',
            columns: ['name', 'secret', 'status', 'owner'],
            filters: ['status'],
          },
        ],
        policies: [
          {
            role: 'editor',
            scope: 'own',
            operations: ['read', 'create', 'update', 'archive', 'export', 'approve'],
            readFields: ['name', 'secret', 'status', 'owner'],
            writeFields: ['name', 'status', 'owner'],
          },
          {
            role: 'viewer',
            scope: 'department',
            operations: ['read'],
            readFields: ['name', 'status'],
            writeFields: [],
          },
        ],
        actions: [
          {
            key: 'close',
            label: '关闭',
            mode: 'immediate',
            inputs: [{ key: 'reason', label: '关闭原因', type: 'text', required: false }],
            steps: [
              {
                key: 'update_main',
                kind: 'update',
                target: { kind: 'main' },
                values: { status: { kind: 'literal', value: 'closed' } },
              },
            ],
          },
        ],
      },
      {
        key: 'person',
        label: '人员',
        fields: [{ key: 'title', label: '姓名', type: 'text' }],
        views: [{ key: 'main', label: '全部', columns: ['title'], filters: [] }],
        policies: [
          {
            role: 'editor',
            scope: 'all',
            operations: ['read', 'create', 'update'],
            readFields: ['title'],
            writeFields: ['title'],
          },
        ],
        actions: [],
      },
    ],
    forms: [
      {
        key: 'asset_create',
        label: '新增资产',
        model: 'asset',
        operation: 'create',
        fields: [
          { key: 'name', label: '名称', order: 2, hidden: false, readOnly: false, required: true },
          { key: 'secret', label: '机密', order: 1, hidden: false, readOnly: false, required: false },
          { key: 'status', label: '状态', order: 3, hidden: false, readOnly: false, required: true },
        ],
      },
      {
        key: 'asset_edit',
        label: '编辑资产',
        model: 'asset',
        operation: 'edit',
        fields: [
          { key: 'name', label: '名称', order: 1, hidden: false, readOnly: true, required: true },
          { key: 'status', label: '状态', order: 2, hidden: false, readOnly: false, required: false },
        ],
      },
      {
        key: 'asset_close',
        label: '关闭资产',
        model: 'asset',
        operation: 'action',
        actionKey: 'close',
        roles: ['editor'],
        fields: [{ key: 'reason', label: '关闭原因', order: 1, hidden: false, readOnly: false, required: false }],
      },
    ],
    pages: [
      {
        key: 'asset_admin_list',
        label: '管理列表',
        component: 'list',
        model: 'asset',
        viewKey: 'main',
        roles: ['editor'],
        createFormKey: 'asset_create',
        editFormKey: 'asset_edit',
        actionFormKeys: ['asset_close'],
        detailPageKey: 'asset_detail',
      },
      {
        key: 'asset_detail',
        label: '资产详情',
        component: 'detail',
        model: 'asset',
        formKey: 'asset_edit',
        editFormKey: 'asset_edit',
        actionFormKeys: ['asset_close'],
        roles: ['editor', 'viewer'],
      },
      {
        key: 'asset_viewer_list',
        label: '只读列表',
        component: 'list',
        model: 'asset',
        viewKey: 'main',
        roles: ['viewer'],
      },
      {
        key: 'person_page',
        label: '人员',
        component: 'list',
        model: 'person',
        viewKey: 'main',
      },
    ],
    navigation: [
      { key: 'nav_admin', label: '资产', pageKey: 'asset_admin_list', roles: ['editor'] },
      { key: 'nav_viewer', label: '只读', pageKey: 'asset_viewer_list', roles: ['viewer'] },
      { key: 'nav_person', label: '人员', pageKey: 'person_page' },
    ],
    home: {
      defaultPageKey: 'asset_admin_list',
      roleEntries: [
        { role: 'viewer', pageKey: 'asset_detail' },
        { role: 'editor', pageKey: 'asset_admin_list' },
      ],
    },
  };
  const result = compileAppBuilderDefinition(input);
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  return result.definition;
}

const def = definition();
const manifest = compileAppBuilderManifest(9, def);
const base = { appId: 9, appName: '资产应用', version: 1, definition: def, manifest };

describe('buildAppBuilderRuntimeConfig', () => {
  it('trims forms, pages, navigation, home and fields for the editor role', () => {
    const runtime = buildAppBuilderRuntimeConfig({ ...base, actor: { userId: 1, roles: ['editor'] } });
    expect(runtime.homePageKey).toBe('asset_admin_list');
    expect(runtime.pages.map((page) => page.key)).toEqual(['asset_admin_list', 'asset_detail', 'person_page']);
    expect(runtime.navigation.map((item) => item.key)).toEqual(['nav_admin', 'nav_person']);
    expect(runtime.forms.map((form) => form.key)).toEqual(['asset_create', 'asset_edit', 'asset_close']);
    expect(runtime.forms[0]!.fields.map((field) => field.key)).toEqual(['name', 'status']);
    expect(runtime.forms[1]!.fields.map((field) => field.key)).toEqual(['name', 'status']);
    const asset = runtime.models.find((model) => model.key === 'asset')!;
    expect(asset.fields.some((field) => field.key === 'secret')).toBe(true);
    expect(asset.views[0]!.columns).toEqual(['name', 'secret', 'status', 'owner']);
  });

  it('applies page/menu role restrictions independently from model data policy', () => {
    const runtime = buildAppBuilderRuntimeConfig({ ...base, actor: { userId: 2, roles: ['viewer'] } });
    expect(runtime.homePageKey).toBe('asset_detail');
    expect(runtime.pages.map((page) => page.key)).toEqual(['asset_detail', 'asset_viewer_list']);
    expect(runtime.navigation.map((item) => item.key)).toEqual(['nav_viewer']);
    expect(runtime.forms).toEqual([]);
    const asset = runtime.models.find((model) => model.key === 'asset')!;
    expect(asset.fields.map((field) => field.key)).toEqual(['name', 'status']);
    expect(asset.views[0]!.columns).toEqual(['name', 'status']);
    const detail = runtime.pages.find((page) => page.key === 'asset_detail')!;
    expect(detail.editFormKey).toBeUndefined();
    expect(detail.actionFormKeys).toBeUndefined();
    const viewerList = runtime.pages.find((page) => page.key === 'asset_viewer_list')!;
    expect(viewerList.createFormKey).toBeUndefined();
    expect(viewerList.detailPageKey).toBeUndefined();
  });

  it('drops pages whose referenced form is unavailable for the actor and falls back home', () => {
    const restricted = structuredClone(def);
    restricted.pages = [
      {
        key: 'create_page',
        label: '新增',
        component: 'form',
        model: 'asset',
        formKey: 'asset_create',
        roles: ['editor'],
      },
      {
        key: 'viewer_page',
        label: '查看',
        component: 'list',
        model: 'asset',
        viewKey: 'main',
        roles: ['viewer'],
      },
    ];
    restricted.navigation = [];
    restricted.home = { defaultPageKey: 'create_page', roleEntries: [] };
    const manifest2 = compileAppBuilderManifest(9, restricted);
    const runtime = buildAppBuilderRuntimeConfig({
      appId: 9,
      appName: '资产应用',
      version: 1,
      definition: restricted,
      manifest: manifest2,
      actor: { userId: 2, roles: ['viewer'] },
    });
    expect(runtime.pages.map((page) => page.key)).toEqual(['viewer_page']);
    expect(runtime.homePageKey).toBe('viewer_page');
  });

  it('returns empty runtime sections when the actor has no matching role policy', () => {
    const runtime = buildAppBuilderRuntimeConfig({ ...base, actor: { userId: 3, roles: ['guest'] } });
    expect(runtime.models).toEqual([]);
    expect(runtime.pages).toEqual([]);
    expect(runtime.forms).toEqual([]);
    expect(runtime.navigation).toEqual([]);
    expect(runtime.homePageKey).toBeNull();
  });
});
