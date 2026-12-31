import { Button, Input, Select, Tag, Typography } from '@douyinfe/semi-ui';
import { Plus } from 'lucide-react';
import { enumValueOf } from '@zenith/shared/core';
import {
  APP_BUILDER_RELATED_CREATE_SUCCESS_MODES,
  type AppBuilderDefinition,
  type AppBuilderPage,
  type AppBuilderRelatedCreateSuccessMode,
  type AppBuilderRelatedList,
} from '@zenith/shared/app-builder';
import { RELATED_CREATE_SUCCESS_OPTIONS, createStarterRelatedList } from './page-editor-utils';
import {
  EditorField,
  EditorRemoveButton,
  asStringArray,
  confirmRemove,
  useAppBuilderRoleOptions,
} from './editor-shared';

export function RelatedListsEditor({
  definition,
  page,
  onChange,
}: Readonly<{
  definition: AppBuilderDefinition;
  page: AppBuilderPage;
  onChange: (nextPage: AppBuilderPage) => void;
}>) {
  const roles = useAppBuilderRoleOptions(definition);
  const relatedLists = page.relatedLists ?? [];

  const updateLists = (next: AppBuilderRelatedList[]) => {
    const { relatedLists: _removed, ...rest } = page;
    onChange(next.length ? { ...rest, relatedLists: next } : rest);
  };
  const updateAt = (index: number, updater: (current: AppBuilderRelatedList) => AppBuilderRelatedList) => {
    updateLists(relatedLists.map((item, itemIndex) => (itemIndex === index ? updater(item) : item)));
  };

  return (
    <div className="app-builder-editor">
      <div className="app-builder-section-head">
        <h4 className="app-builder-section-title">
          关联记录列表
          <Typography.Text type="tertiary" size="small">
            {relatedLists.length}
          </Typography.Text>
        </h4>
        <Button
          size="small"
          theme="light"
          icon={<Plus size={14} />}
          disabled={definition.models.length === 0}
          onClick={() => updateLists([...relatedLists, createStarterRelatedList(definition, page)])}
        >
          添加关联列表
        </Button>
      </div>
      <Typography.Text type="tertiary" size="small">
        绑定子模型指向当前父模型的关联字段与查询视图；发布预检会校验模型、关联方向、视图、角色、新增表单与跳转目标。
      </Typography.Text>
      {relatedLists.length === 0 ? (
        <Typography.Text className="app-builder-editor-empty" type="tertiary">
          尚未配置关联列表
        </Typography.Text>
      ) : (
        relatedLists.map((related, relatedIndex) => {
          const childModel = definition.models.find((model) => model.key === related.model);
          const relationFields = (childModel?.fields ?? []).filter(
            (field) => field.type === 'relation' && field.targetModel === page.model,
          );
          const createForms = definition.forms.filter(
            (form) => form.model === related.model && form.operation === 'create',
          );
          const detailPages = definition.pages.filter(
            (candidate) => candidate.model === related.model && candidate.component === 'detail',
          );
          return (
            <div key={relatedIndex} className="zx-panel app-builder-editor-section">
              <div className="app-builder-section-head">
                <h5 className="app-builder-section-title">
                  {related.label || '未命名关联列表'}
                  <Tag size="small">{related.key || '未设置标识'}</Tag>
                  <Typography.Text type="tertiary" size="small">
                    {childModel?.label || related.model || '未选择子模型'}
                  </Typography.Text>
                </h5>
                <EditorRemoveButton
                  label="删除关联列表"
                  onClick={() =>
                    confirmRemove('删除关联列表', `删除关联列表「${related.label || related.key}」？`, () =>
                      updateLists(relatedLists.filter((_, index) => index !== relatedIndex)),
                    )
                  }
                />
              </div>
              <div className="app-builder-edit-grid app-builder-edit-grid--pages">
                <EditorField label="列表标识">
                  {(labelId) => (
                    <Input
                      aria-labelledby={labelId}
                      value={related.key}
                      placeholder="如 tickets"
                      onChange={(key) => updateAt(relatedIndex, (current) => ({ ...current, key: key.trim() }))}
                    />
                  )}
                </EditorField>
                <EditorField label="列表名称">
                  {(labelId) => (
                    <Input
                      aria-labelledby={labelId}
                      value={related.label}
                      placeholder="如 关联工单"
                      onChange={(label) => updateAt(relatedIndex, (current) => ({ ...current, label }))}
                    />
                  )}
                </EditorField>
                <EditorField label="子模型">
                  {(labelId) => (
                    <Select
                      aria-labelledby={labelId}
                      filter
                      value={related.model || undefined}
                      placeholder="选择子模型"
                      optionList={definition.models.map((model) => ({
                        value: model.key,
                        label: `${model.label || model.key}（${model.key}）`,
                      }))}
                      onChange={(value) => {
                        if (typeof value !== 'string') return;
                        const nextModel = definition.models.find((model) => model.key === value);
                        const firstRelation = nextModel?.fields.find(
                          (field) => field.type === 'relation' && field.targetModel === page.model,
                        );
                        updateAt(relatedIndex, (current) => {
                          const {
                            createFormKey: _form,
                            detailPageKey: _page,
                            createSuccess: _success,
                            ...rest
                          } = current;
                          return {
                            ...rest,
                            model: value,
                            relationField: firstRelation?.key ?? '',
                            viewKey: nextModel?.views[0]?.key ?? '',
                          };
                        });
                      }}
                    />
                  )}
                </EditorField>
                <EditorField label="关联字段">
                  {(labelId) => (
                    <Select
                      aria-labelledby={labelId}
                      value={
                        relationFields.some((field) => field.key === related.relationField)
                          ? related.relationField
                          : undefined
                      }
                      placeholder={
                        relationFields.length ? '选择指向父模型的关联字段' : '子模型缺少指向当前父模型的关联字段'
                      }
                      optionList={relationFields.map((field) => ({
                        value: field.key,
                        label: `${field.label || field.key}（${field.key}）`,
                      }))}
                      onChange={(value) =>
                        updateAt(relatedIndex, (current) => ({
                          ...current,
                          relationField: typeof value === 'string' ? value : '',
                        }))
                      }
                    />
                  )}
                </EditorField>
                <EditorField label="查询视图">
                  {(labelId) => (
                    <Select
                      aria-labelledby={labelId}
                      value={related.viewKey || undefined}
                      placeholder="选择子模型视图"
                      optionList={(childModel?.views ?? []).map((view) => ({
                        value: view.key,
                        label: `${view.label || view.key}（${view.key}）`,
                      }))}
                      onChange={(value) =>
                        updateAt(relatedIndex, (current) => ({
                          ...current,
                          viewKey: typeof value === 'string' ? value : '',
                        }))
                      }
                    />
                  )}
                </EditorField>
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
                      value={related.roles ?? []}
                      optionList={roles}
                      onChange={(value) => {
                        const next = asStringArray(value);
                        updateAt(relatedIndex, (current) => ({
                          ...current,
                          roles: next.length ? next : undefined,
                        }));
                      }}
                    />
                  )}
                </EditorField>
                <EditorField label="新增表单">
                  {(labelId) => (
                    <Select
                      aria-labelledby={labelId}
                      showClear
                      placeholder="不开放关联新增"
                      value={related.createFormKey || undefined}
                      optionList={createForms.map((form) => ({
                        value: form.key,
                        label: `${form.label || form.key}（${form.key}）`,
                      }))}
                      onChange={(value) => {
                        const nextKey = typeof value === 'string' ? value : undefined;
                        updateAt(relatedIndex, (current) => {
                          const { createSuccess: _success, ...rest } = current;
                          return nextKey ? { ...rest, createFormKey: nextKey } : rest;
                        });
                      }}
                    />
                  )}
                </EditorField>
                <EditorField label="创建成功后">
                  {(labelId) => (
                    <Select
                      aria-labelledby={labelId}
                      disabled={!related.createFormKey}
                      value={related.createSuccess ?? 'refresh'}
                      optionList={RELATED_CREATE_SUCCESS_OPTIONS}
                      onChange={(value) => {
                        const mode = enumValueOf(APP_BUILDER_RELATED_CREATE_SUCCESS_MODES, value) as
                          | AppBuilderRelatedCreateSuccessMode
                          | undefined;
                        updateAt(relatedIndex, (current) => {
                          if (!mode) return current;
                          if (mode === 'refresh') {
                            const { createSuccess: _success, ...rest } = current;
                            return rest;
                          }
                          return { ...current, createSuccess: mode };
                        });
                      }}
                    />
                  )}
                </EditorField>
                <EditorField label="子记录详情页">
                  {(labelId) => (
                    <Select
                      aria-labelledby={labelId}
                      showClear
                      value={related.detailPageKey || undefined}
                      placeholder="不配置详情跳转"
                      optionList={detailPages.map((candidate) => ({
                        value: candidate.key,
                        label: `${candidate.label || candidate.key}（${candidate.key}）`,
                      }))}
                      onChange={(value) => {
                        const nextKey = typeof value === 'string' ? value : undefined;
                        updateAt(relatedIndex, (current) => {
                          if (nextKey) return { ...current, detailPageKey: nextKey };
                          const { detailPageKey: _detail, createSuccess: _success, ...rest } = current;
                          return rest;
                        });
                      }}
                    />
                  )}
                </EditorField>
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}
