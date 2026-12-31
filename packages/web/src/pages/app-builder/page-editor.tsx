import { Button, Empty, Input, Select, Tag, Typography } from '@douyinfe/semi-ui';
import { Plus } from 'lucide-react';
import { enumValueOf } from '@zenith/shared/core';
import {
  APP_BUILDER_PAGE_COMPONENTS,
  type AppBuilderDefinition,
  type AppBuilderForm,
  type AppBuilderFormOperation,
  type AppBuilderPage,
  type AppBuilderPageComponent,
} from '@zenith/shared/app-builder';
import {
  PAGE_COMPONENT_OPTIONS,
  PAGE_COMPONENT_LABELS,
  createStarterPage,
  removePage,
  renamePageKey,
} from './definition-utils';
import {
  EditorField,
  EditorRemoveButton,
  asStringArray,
  confirmRemove,
  modelOptions,
  useAppBuilderRoleOptions,
} from './editor-shared';
import { PageParamsEditor } from './page-param-editor';
import { RelatedListsEditor } from './page-related-list-editor';
import { WorkbenchEditor } from './workbench-editor';

function formOptions(forms: readonly AppBuilderForm[], modelKey: string, operation?: AppBuilderFormOperation) {
  return forms
    .filter((form) => form.model === modelKey && (!operation || form.operation === operation))
    .map((form) => ({
      value: form.key,
      label: `${form.label || form.key}（${form.key}）`,
    }));
}

function pageOptions(definition: AppBuilderDefinition, modelKey: string, component: AppBuilderPageComponent) {
  return definition.pages
    .filter((page) => page.model === modelKey && page.component === component)
    .map((page) => ({ value: page.key, label: `${page.label || page.key}（${page.key}）` }));
}

function PageSection({
  definition,
  page,
  pageIndex,
  onChange,
}: Readonly<{
  definition: AppBuilderDefinition;
  page: AppBuilderPage;
  pageIndex: number;
  onChange: (next: AppBuilderDefinition) => void;
}>) {
  const roles = useAppBuilderRoleOptions(definition);
  const model = definition.models.find((item) => item.key === page.model);

  const updatePage = (updater: (current: AppBuilderPage) => AppBuilderPage) => {
    onChange({
      ...definition,
      pages: definition.pages.map((item, index) => (index === pageIndex ? updater(item) : item)),
    });
  };

  const changeModel = (modelKey: string) => {
    const nextModel = definition.models.find((item) => item.key === modelKey);
    updatePage((current) => {
      const { relatedLists: _related, params: _params, paramBindings: _bindings, ...rest } = current;
      return {
        ...rest,
        model: modelKey,
        viewKey: nextModel?.views[0]?.key,
        formKey: undefined,
        createFormKey: undefined,
        editFormKey: undefined,
        actionFormKeys: undefined,
        detailPageKey: undefined,
      };
    });
  };

  return (
    <section className="zx-panel app-builder-editor-section">
      <div className="app-builder-section-head">
        <h3 className="app-builder-section-title">
          {page.label || '未命名页面'}
          <Tag size="small">{PAGE_COMPONENT_LABELS[page.component]}</Tag>
          <Typography.Text type="tertiary" size="small">
            {page.key}
          </Typography.Text>
        </h3>
        <EditorRemoveButton
          label="删除页面"
          onClick={() =>
            confirmRemove('删除页面', `删除页面「${page.label || page.key}」并清理菜单与入口引用，确认删除？`, () => {
              onChange(removePage(definition, pageIndex));
            })
          }
        />
      </div>
      <div className="app-builder-edit-grid app-builder-edit-grid--pages">
        <EditorField label="页面标识">
          {(labelId) => (
            <Input
              aria-labelledby={labelId}
              value={page.key}
              placeholder="如 device_list"
              onChange={(key) => onChange(renamePageKey(definition, pageIndex, key.trim()))}
            />
          )}
        </EditorField>
        <EditorField label="页面名称">
          {(labelId) => (
            <Input
              aria-labelledby={labelId}
              value={page.label}
              placeholder="如 设备列表"
              onChange={(label) => updatePage((current) => ({ ...current, label }))}
            />
          )}
        </EditorField>
        <EditorField label="组件类型">
          {(labelId) => (
            <Select
              aria-labelledby={labelId}
              value={page.component}
              optionList={PAGE_COMPONENT_OPTIONS}
              onChange={(value) => {
                const component = enumValueOf(APP_BUILDER_PAGE_COMPONENTS, value) as
                  | AppBuilderPageComponent
                  | undefined;
                if (!component) return;
                updatePage((current) => {
                  const targetModel =
                    definition.models.find((item) => item.key === current.model) ?? definition.models[0];
                  return {
                    ...current,
                    component,
                    model: component === 'workbench' ? undefined : (current.model ?? targetModel?.key),
                    viewKey: component === 'list' ? current.viewKey || targetModel?.views[0]?.key : undefined,
                    detailPageKey: component === 'list' ? current.detailPageKey : undefined,
                    createFormKey: component === 'list' ? current.createFormKey : undefined,
                    formKey: component === 'list' || component === 'workbench' ? undefined : current.formKey,
                    editFormKey: component === 'workbench' ? undefined : current.editFormKey,
                    actionFormKeys: component === 'workbench' ? undefined : current.actionFormKeys,
                    relatedLists: component === 'detail' ? current.relatedLists : undefined,
                    params: component === 'form' ? current.params : undefined,
                    paramBindings: component === 'form' ? current.paramBindings : undefined,
                    workbench: component === 'workbench' ? (current.workbench ?? { widgets: [] }) : undefined,
                  };
                });
              }}
            />
          )}
        </EditorField>
        {page.component !== 'workbench' && (
          <EditorField label="绑定模型">
            {(labelId) => (
              <Select
                aria-labelledby={labelId}
                filter
                value={page.model || undefined}
                placeholder="选择模型"
                optionList={modelOptions(definition, page.model ?? '')}
                onChange={(value) => {
                  if (typeof value === 'string') changeModel(value);
                }}
              />
            )}
          </EditorField>
        )}
        <EditorField label="可见角色">
          {(labelId) => (
            <Select
              aria-labelledby={labelId}
              multiple
              filter
              showClear
              maxTagCount={3}
              showRestTagsPopover
              placeholder="留空表示所有角色"
              value={page.roles ?? []}
              optionList={roles}
              onChange={(value) => {
                const next = asStringArray(value);
                updatePage((current) => ({ ...current, roles: next.length ? next : undefined }));
              }}
            />
          )}
        </EditorField>

        {page.component === 'list' && (
          <>
            <EditorField label="列表视图">
              {(labelId) => (
                <Select
                  aria-labelledby={labelId}
                  value={page.viewKey || undefined}
                  placeholder="选择模型视图"
                  optionList={(model?.views ?? []).map((view) => ({
                    value: view.key,
                    label: `${view.label || view.key}（${view.key}）`,
                  }))}
                  onChange={(value) =>
                    updatePage((current) => ({
                      ...current,
                      viewKey: typeof value === 'string' ? value : undefined,
                    }))
                  }
                />
              )}
            </EditorField>
            <EditorField label="新增表单">
              {(labelId) => (
                <Select
                  aria-labelledby={labelId}
                  showClear
                  placeholder="不开放新增"
                  value={page.createFormKey || undefined}
                  optionList={formOptions(definition.forms, page.model ?? '', 'create')}
                  onChange={(value) =>
                    updatePage((current) => ({
                      ...current,
                      createFormKey: typeof value === 'string' ? value : undefined,
                    }))
                  }
                />
              )}
            </EditorField>
            <EditorField label="编辑表单">
              {(labelId) => (
                <Select
                  aria-labelledby={labelId}
                  showClear
                  placeholder="不开放编辑"
                  value={page.editFormKey || undefined}
                  optionList={formOptions(definition.forms, page.model ?? '', 'edit')}
                  onChange={(value) =>
                    updatePage((current) => ({
                      ...current,
                      editFormKey: typeof value === 'string' ? value : undefined,
                    }))
                  }
                />
              )}
            </EditorField>
            <EditorField label="行内动作表单">
              {(labelId) => (
                <Select
                  aria-labelledby={labelId}
                  multiple
                  filter
                  maxTagCount={3}
                  showRestTagsPopover
                  placeholder="选择动作表单"
                  value={page.actionFormKeys ?? []}
                  optionList={formOptions(definition.forms, page.model ?? '', 'action')}
                  onChange={(value) => {
                    const next = asStringArray(value);
                    updatePage((current) => ({
                      ...current,
                      actionFormKeys: next.length ? next : undefined,
                    }));
                  }}
                />
              )}
            </EditorField>
            <EditorField label="详情页">
              {(labelId) => (
                <Select
                  aria-labelledby={labelId}
                  showClear
                  placeholder="不配置详情页"
                  value={page.detailPageKey || undefined}
                  optionList={pageOptions(definition, page.model ?? '', 'detail')}
                  onChange={(value) =>
                    updatePage((current) => ({
                      ...current,
                      detailPageKey: typeof value === 'string' ? value : undefined,
                    }))
                  }
                />
              )}
            </EditorField>
          </>
        )}

        {page.component === 'detail' && (
          <>
            <EditorField label="详情展示表单">
              {(labelId) => (
                <Select
                  aria-labelledby={labelId}
                  showClear
                  placeholder="使用模型全部字段"
                  value={page.formKey || undefined}
                  optionList={formOptions(definition.forms, page.model ?? '')}
                  onChange={(value) =>
                    updatePage((current) => ({
                      ...current,
                      formKey: typeof value === 'string' ? value : undefined,
                    }))
                  }
                />
              )}
            </EditorField>
            <EditorField label="编辑表单">
              {(labelId) => (
                <Select
                  aria-labelledby={labelId}
                  showClear
                  placeholder="不开放编辑"
                  value={page.editFormKey || undefined}
                  optionList={formOptions(definition.forms, page.model ?? '', 'edit')}
                  onChange={(value) =>
                    updatePage((current) => ({
                      ...current,
                      editFormKey: typeof value === 'string' ? value : undefined,
                    }))
                  }
                />
              )}
            </EditorField>
            <EditorField label="动作表单">
              {(labelId) => (
                <Select
                  aria-labelledby={labelId}
                  multiple
                  filter
                  maxTagCount={3}
                  showRestTagsPopover
                  placeholder="选择动作表单"
                  value={page.actionFormKeys ?? []}
                  optionList={formOptions(definition.forms, page.model ?? '', 'action')}
                  onChange={(value) => {
                    const next = asStringArray(value);
                    updatePage((current) => ({
                      ...current,
                      actionFormKeys: next.length ? next : undefined,
                    }));
                  }}
                />
              )}
            </EditorField>
          </>
        )}

        {page.component === 'form' && (
          <EditorField label="表单">
            {(labelId) => (
              <Select
                aria-labelledby={labelId}
                value={page.formKey || undefined}
                placeholder="选择表单"
                optionList={formOptions(definition.forms, page.model ?? '')}
                onChange={(value) =>
                  updatePage((current) => ({
                    ...current,
                    formKey: typeof value === 'string' ? value : undefined,
                  }))
                }
              />
            )}
          </EditorField>
        )}
      </div>
      {page.component === 'workbench' && (
        <WorkbenchEditor definition={definition} page={page} onChange={(nextPage) => updatePage(() => nextPage)} />
      )}
      {page.component === 'detail' && (
        <RelatedListsEditor definition={definition} page={page} onChange={(nextPage) => updatePage(() => nextPage)} />
      )}
      {page.component === 'form' && (
        <PageParamsEditor definition={definition} page={page} onChange={(nextPage) => updatePage(() => nextPage)} />
      )}
    </section>
  );
}

export function PagesEditor({
  definition,
  onChange,
}: Readonly<{
  definition: AppBuilderDefinition;
  onChange: (next: AppBuilderDefinition) => void;
}>) {
  const addPage = () => {
    const page = createStarterPage(definition);
    const pageKeys = new Set(definition.pages.map((item) => item.key));
    onChange({
      ...definition,
      pages: [...definition.pages, page],
      home: {
        ...definition.home,
        defaultPageKey:
          !definition.home.defaultPageKey || !pageKeys.has(definition.home.defaultPageKey)
            ? page.key
            : definition.home.defaultPageKey,
      },
    });
  };
  return (
    <div className="app-builder-editor">
      <div className="app-builder-inline-actions">
        <Button type="primary" icon={<Plus size={14} />} disabled={definition.models.length === 0} onClick={addPage}>
          添加页面
        </Button>
        <Typography.Text type="tertiary" size="small">
          页面与菜单角色只控制入口可见性；字段与数据范围仍由模型权限策略决定，服务端按当前账号裁剪配置。
        </Typography.Text>
      </div>
      {definition.pages.length === 0 ? (
        <Empty description="还没有页面，点击「添加页面」配置列表、详情或表单页面" />
      ) : (
        definition.pages.map((page, pageIndex) => (
          <PageSection key={pageIndex} definition={definition} page={page} pageIndex={pageIndex} onChange={onChange} />
        ))
      )}
    </div>
  );
}
