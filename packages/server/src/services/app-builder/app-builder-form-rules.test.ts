import { describe, expect, it } from 'vitest';
import { compileAppBuilderDefinition, type AppBuilderDefinition } from '@zenith/shared/app-builder';
import { planAppBuilderFormSubmission } from './app-builder-form-rules';

function formApp(): AppBuilderDefinition {
  return {
    schemaVersion: 2,
    models: [
      {
        key: 'asset',
        label: '资产',
        fields: [
          { key: 'name', label: '名称', type: 'text', required: true },
          { key: 'note', label: '备注', type: 'text' },
          { key: 'status', label: '状态', type: 'enum', required: true, options: ['active', 'closed'] },
        ],
        views: [{ key: 'main', label: '全部', columns: ['name', 'status'], filters: ['status'] }],
        policies: [
          {
            role: 'editor',
            scope: 'all',
            operations: ['read', 'create', 'update', 'archive', 'export', 'approve'],
            readFields: ['name', 'note', 'status'],
            writeFields: ['name', 'note', 'status'],
          },
          {
            role: 'viewer',
            scope: 'all',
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
            inputs: [{ key: 'status', label: '新状态', type: 'enum', options: ['active', 'closed'], required: true }],
            steps: [
              {
                key: 'update_main',
                kind: 'update',
                target: { kind: 'main' },
                values: { status: { kind: 'input', key: 'status' } },
              },
            ],
          },
          {
            key: 'archive_asset',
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
        key: 'asset_create',
        label: '新增资产',
        model: 'asset',
        operation: 'create',
        roles: ['editor'],
        fields: [
          { key: 'name', label: '名称', order: 1, hidden: false, readOnly: false, required: true },
          {
            key: 'note',
            label: '来源',
            order: 2,
            hidden: true,
            readOnly: false,
            required: false,
            defaultValue: 'auto',
          },
          {
            key: 'status',
            label: '状态',
            order: 3,
            hidden: false,
            readOnly: true,
            required: true,
            defaultValue: 'active',
          },
        ],
      },
      {
        key: 'asset_edit',
        label: '编辑资产',
        model: 'asset',
        operation: 'edit',
        roles: ['editor'],
        fields: [
          { key: 'name', label: '名称', order: 1, hidden: false, readOnly: false, required: true },
          { key: 'note', label: '备注', order: 2, hidden: false, readOnly: false, required: false },
        ],
      },
      {
        key: 'asset_close',
        label: '关闭资产',
        model: 'asset',
        operation: 'action',
        actionKey: 'close',
        fields: [{ key: 'status', label: '新状态', order: 1, hidden: false, readOnly: false, required: true }],
      },
      {
        key: 'asset_archive',
        label: '归档资产',
        model: 'asset',
        operation: 'action',
        actionKey: 'archive_asset',
        fields: [],
      },
    ],
    pages: [
      {
        key: 'asset_list',
        label: '资产列表',
        component: 'list',
        model: 'asset',
        viewKey: 'main',
        createFormKey: 'asset_create',
        editFormKey: 'asset_edit',
        actionFormKeys: ['asset_close', 'asset_archive'],
        roles: ['editor'],
      },
      {
        key: 'asset_detail',
        label: '资产详情',
        component: 'detail',
        model: 'asset',
        editFormKey: 'asset_edit',
      },
      {
        key: 'asset_public',
        label: '公开表单',
        component: 'form',
        model: 'asset',
        formKey: 'asset_edit',
      },
    ],
    navigation: [{ key: 'nav_assets', label: '资产', pageKey: 'asset_list', roles: ['editor'] }],
    home: { defaultPageKey: 'asset_list', roleEntries: [{ role: 'viewer', pageKey: 'asset_detail' }] },
  };
}

function definition(): AppBuilderDefinition {
  const result = compileAppBuilderDefinition(formApp());
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  return result.definition;
}

describe('app-builder form submission rules', () => {
  it('applies defaults, rejects extra/hidden/readonly fields and enforces form required fields', () => {
    const def = definition();
    const created = planAppBuilderFormSubmission({
      definition: def,
      formKey: 'asset_create',
      pageKey: 'asset_list',
      actorRoles: ['editor'],
      values: { name: '服务器' },
    });
    expect(created.values).toEqual({ name: '服务器', note: 'auto', status: 'active' });
    expect(created.form.operation).toBe('create');

    expect(() =>
      planAppBuilderFormSubmission({
        definition: def,
        formKey: 'asset_create',
        pageKey: 'asset_list',
        actorRoles: ['editor'],
        values: { name: '服务器', note: '伪造' },
      }),
    ).toThrow(/隐藏/);
    expect(() =>
      planAppBuilderFormSubmission({
        definition: def,
        formKey: 'asset_create',
        pageKey: 'asset_list',
        actorRoles: ['editor'],
        values: { name: '服务器', status: 'closed' },
      }),
    ).toThrow(/只读/);
    expect(() =>
      planAppBuilderFormSubmission({
        definition: def,
        formKey: 'asset_create',
        pageKey: 'asset_list',
        actorRoles: ['editor'],
        values: { name: '服务器', ghost: 1 },
      }),
    ).toThrow(/表单不包含字段/);
    expect(() =>
      planAppBuilderFormSubmission({
        definition: def,
        formKey: 'asset_edit',
        pageKey: 'asset_detail',
        actorRoles: ['editor'],
        recordId: 1,
        expectedRevision: 1,
        values: { note: '缺少名称' },
      }),
    ).toThrow(/名称/);
    expect(() =>
      planAppBuilderFormSubmission({
        definition: def,
        formKey: 'asset_create',
        pageKey: 'asset_list',
        actorRoles: ['editor'],
        recordId: 1,
        values: { name: '服务器' },
      }),
    ).toThrow(/新增表单不接受记录引用/);
  });

  it('validates record references and action bindings for edit and action forms', () => {
    const def = definition();
    expect(() =>
      planAppBuilderFormSubmission({
        definition: def,
        formKey: 'asset_edit',
        pageKey: 'asset_detail',
        actorRoles: ['editor'],
        values: { name: '服务器' },
      }),
    ).toThrow(/记录引用|记录修订号|记录/);
    const edit = planAppBuilderFormSubmission({
      definition: def,
      formKey: 'asset_edit',
      pageKey: 'asset_detail',
      actorRoles: ['editor'],
      recordId: 3,
      expectedRevision: 2,
      values: { name: '服务器', note: null },
    });
    expect(edit).toMatchObject({ recordId: 3, expectedRevision: 2, values: { name: '服务器', note: null } });

    const action = planAppBuilderFormSubmission({
      definition: def,
      formKey: 'asset_close',
      pageKey: 'asset_list',
      actorRoles: ['editor'],
      recordId: 3,
      expectedRevision: 2,
      values: { status: 'closed' },
    });
    expect(action.action?.key).toBe('close');
    expect(action.values).toEqual({ status: 'closed' });
    expect(() =>
      planAppBuilderFormSubmission({
        definition: def,
        formKey: 'asset_close',
        pageKey: 'asset_list',
        actorRoles: ['editor'],
        recordId: 3,
        expectedRevision: 2,
        values: { status: 'bogus' },
      }),
    ).toThrow(/允许范围/);
    expect(() =>
      planAppBuilderFormSubmission({
        definition: def,
        formKey: 'asset_close',
        pageKey: 'asset_list',
        actorRoles: ['editor'],
        recordId: 3,
        expectedRevision: 2,
        values: {},
      }),
    ).toThrow(/新状态/);
    expect(() =>
      planAppBuilderFormSubmission({
        definition: def,
        formKey: 'asset_archive',
        pageKey: 'asset_list',
        actorRoles: ['editor'],
        recordId: 3,
        expectedRevision: 2,
        values: { status: 'closed' },
      }),
    ).toThrow(/归档动作|表单不包含字段/);
  });

  it('rejects forged page/form references and role-restricted forms or pages', () => {
    const def = definition();
    expect(() =>
      planAppBuilderFormSubmission({
        definition: def,
        formKey: 'asset_create',
        pageKey: 'asset_detail',
        actorRoles: ['editor'],
        values: { name: '服务器' },
      }),
    ).toThrow(/未配置表单/);
    expect(() =>
      planAppBuilderFormSubmission({
        definition: def,
        formKey: 'asset_create',
        pageKey: 'asset_list',
        actorRoles: ['viewer'],
        values: { name: '服务器' },
      }),
    ).toThrow(/无权/);
    expect(() =>
      planAppBuilderFormSubmission({
        definition: def,
        formKey: 'asset_edit',
        pageKey: 'asset_detail',
        actorRoles: ['viewer'],
        recordId: 1,
        expectedRevision: 1,
        values: { name: '服务器' },
      }),
    ).toThrow(/无权/);
    expect(() =>
      planAppBuilderFormSubmission({
        definition: def,
        formKey: 'missing_form',
        pageKey: 'asset_list',
        actorRoles: ['editor'],
        values: {},
      }),
    ).toThrow(/不存在/);
    expect(() =>
      planAppBuilderFormSubmission({
        definition: def,
        formKey: 'asset_edit',
        pageKey: 'missing_page',
        actorRoles: ['editor'],
        recordId: 1,
        expectedRevision: 1,
        values: { name: '服务器' },
      }),
    ).toThrow(/不存在/);
  });
});
