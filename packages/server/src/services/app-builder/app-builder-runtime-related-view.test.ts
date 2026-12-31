import { describe, expect, it } from 'vitest';
import { compileAppBuilderDefinition, type AppBuilderDefinition } from '@zenith/shared/app-builder';
import { compileAppBuilderManifest } from './app-builder-compiler';
import { buildAppBuilderRuntimeConfig } from './app-builder-runtime-view';

function relatedDefinition(): AppBuilderDefinition {
  const input: AppBuilderDefinition = {
    schemaVersion: 2,
    models: [
      {
        key: 'asset',
        label: '资产',
        fields: [{ key: 'name', label: '名称', type: 'text', required: true }],
        views: [{ key: 'all', label: '全部', columns: ['name'], filters: [] }],
        policies: [
          { role: 'editor', scope: 'all', operations: ['read'], readFields: ['name'], writeFields: [] },
          { role: 'operator', scope: 'all', operations: ['read'], readFields: ['name'], writeFields: [] },
          { role: 'viewer', scope: 'all', operations: ['read'], readFields: ['name'], writeFields: [] },
          { role: 'write_only_link', scope: 'all', operations: ['read'], readFields: ['name'], writeFields: [] },
        ],
        actions: [],
      },
      {
        key: 'ticket',
        label: '工单',
        fields: [
          { key: 'title', label: '标题', type: 'text', required: true },
          { key: 'asset', label: '资产', type: 'relation', targetModel: 'asset', required: true },
        ],
        views: [{ key: 'all', label: '全部', columns: ['title', 'asset'], filters: [] }],
        policies: [
          {
            role: 'editor',
            scope: 'all',
            operations: ['read', 'create'],
            readFields: ['title', 'asset'],
            writeFields: ['title', 'asset'],
          },
          {
            role: 'operator',
            scope: 'all',
            operations: ['read', 'create'],
            readFields: ['title', 'asset'],
            writeFields: ['title'],
          },
          { role: 'viewer', scope: 'all', operations: ['read'], readFields: ['title'], writeFields: [] },
          {
            role: 'write_only_link',
            scope: 'all',
            operations: ['read', 'create'],
            readFields: ['title'],
            writeFields: ['title', 'asset'],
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
        fields: [{ key: 'title', label: '标题', order: 1, hidden: false, readOnly: false, required: true }],
      },
    ],
    pages: [
      {
        key: 'asset_list',
        label: '资产列表',
        component: 'list',
        model: 'asset',
        viewKey: 'all',
        detailPageKey: 'asset_detail',
      },
      {
        key: 'asset_detail',
        label: '资产详情',
        component: 'detail',
        model: 'asset',
        relatedLists: [
          {
            key: 'tickets',
            label: '关联工单',
            model: 'ticket',
            relationField: 'asset',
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
        roles: ['editor'],
      },
    ],
    navigation: [{ key: 'nav_assets', label: '资产', pageKey: 'asset_list' }],
    home: { defaultPageKey: 'asset_list', roleEntries: [] },
  };
  const compiled = compileAppBuilderDefinition(input);
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.issues));
  return compiled.definition;
}

const def = relatedDefinition();
const manifest = compileAppBuilderManifest(11, def);
const base = { appId: 11, appName: '资产工单', version: 1, definition: def, manifest };

describe('buildAppBuilderRuntimeConfig related lists and page contexts', () => {
  it('keeps related list create/detail bindings only when child model, write field, form and page are authorized', () => {
    const editor = buildAppBuilderRuntimeConfig({ ...base, actor: { userId: 1, roles: ['editor'] } });
    const related = editor.pages.find((page) => page.key === 'asset_detail')!.relatedLists![0]!;
    expect(related.createFormKey).toBe('ticket_create');
    expect(related.detailPageKey).toBe('ticket_detail');
    expect(related.createSuccess).toBe('detail');
    expect(editor.pages.some((page) => page.key === 'ticket_detail')).toBe(true);

    const operator = buildAppBuilderRuntimeConfig({ ...base, actor: { userId: 2, roles: ['operator'] } });
    const operatorRelated = operator.pages.find((page) => page.key === 'asset_detail')!.relatedLists![0]!;
    expect(operatorRelated.createFormKey).toBeUndefined();
    expect(operatorRelated.createSuccess).toBeUndefined();
    expect(operatorRelated.detailPageKey).toBeUndefined();
  });

  it('drops related lists whose child relation field or role is not accessible', () => {
    const viewer = buildAppBuilderRuntimeConfig({ ...base, actor: { userId: 3, roles: ['viewer'] } });
    // viewer 无子模型关联字段读权限，运行时字段被裁剪后关联列表不返回
    expect(viewer.models.find((model) => model.key === 'ticket')!.fields.map((field) => field.key)).toEqual(['title']);
    expect(viewer.pages.find((page) => page.key === 'asset_detail')!.relatedLists).toBeUndefined();

    const guest = buildAppBuilderRuntimeConfig({ ...base, actor: { userId: 4, roles: ['guest'] } });
    expect(guest.pages).toEqual([]);
  });

  it('does not expose related membership through write permission on the relation field', () => {
    const runtime = buildAppBuilderRuntimeConfig({ ...base, actor: { userId: 5, roles: ['write_only_link'] } });
    const child = runtime.models.find((model) => model.key === 'ticket');
    expect(child?.fields.some((field) => field.key === 'asset')).toBe(true);
    expect(runtime.pages.find((page) => page.key === 'asset_detail')?.relatedLists).toBeUndefined();
  });
});
