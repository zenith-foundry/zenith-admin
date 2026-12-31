import { Button, Checkbox, Input, Select, Tag, Typography } from '@douyinfe/semi-ui';
import { Plus } from 'lucide-react';
import { enumValueOf } from '@zenith/shared/core';
import {
  APP_BUILDER_PAGE_PARAM_TYPES,
  type AppBuilderDefinition,
  type AppBuilderPage,
  type AppBuilderPageParam,
  type AppBuilderPageParamType,
} from '@zenith/shared/app-builder';
import { PAGE_PARAM_TYPE_OPTIONS, createStarterPageParam, createStarterPageParamBinding } from './page-editor-utils';
import { EditorField, EditorRemoveButton, EnumOptionsInput } from './editor-shared';

export function PageParamsEditor({
  definition,
  page,
  onChange,
}: Readonly<{
  definition: AppBuilderDefinition;
  page: AppBuilderPage;
  onChange: (nextPage: AppBuilderPage) => void;
}>) {
  const model = definition.models.find((item) => item.key === page.model);
  const params = page.params ?? [];
  const bindings = page.paramBindings ?? [];
  const update = (next: { params?: AppBuilderPageParam[]; bindings?: { param: string; field: string }[] }) => {
    const { params: _params, paramBindings: _bindings, ...rest } = page;
    const nextParams = next.params ?? params;
    const nextBindings = next.bindings ?? bindings;
    onChange({
      ...rest,
      ...(nextParams.length ? { params: nextParams } : {}),
      ...(nextBindings.length ? { paramBindings: nextBindings } : {}),
    });
  };

  return (
    <div className="app-builder-editor">
      <div className="app-builder-section-head">
        <h4 className="app-builder-section-title">
          页面参数与上下文绑定
          <Typography.Text type="tertiary" size="small">
            {params.length} 个参数 / {bindings.length} 条绑定
          </Typography.Text>
        </h4>
        <div className="app-builder-inline-actions">
          <Button
            size="small"
            theme="light"
            icon={<Plus size={14} />}
            onClick={() => update({ params: [...params, createStarterPageParam(page)] })}
          >
            添加参数
          </Button>
          <Button
            size="small"
            theme="light"
            icon={<Plus size={14} />}
            disabled={params.length === 0}
            onClick={() => update({ bindings: [...bindings, createStarterPageParamBinding(page)] })}
          >
            添加字段绑定
          </Button>
        </div>
      </div>
      <Typography.Text type="tertiary" size="small">
        新增表单页可用有类型 URL 参数绑定目标字段；绑定字段作为只读上下文字段展示，提交值不能覆盖。
      </Typography.Text>
      {params.length === 0 ? (
        <Typography.Text className="app-builder-editor-empty" type="tertiary">
          尚未配置页面参数
        </Typography.Text>
      ) : (
        params.map((param, paramIndex) => (
          <div key={paramIndex} className="zx-panel app-builder-editor-section">
            <div className="app-builder-section-head">
              <h5 className="app-builder-section-title">
                {param.label || '未命名参数'}
                <Tag size="small">{param.key || '未设置标识'}</Tag>
              </h5>
              <EditorRemoveButton
                label="删除页面参数"
                onClick={() =>
                  update({
                    params: params.filter((_, index) => index !== paramIndex),
                    bindings: bindings.filter((binding) => binding.param !== param.key),
                  })
                }
              />
            </div>
            <div className="app-builder-edit-grid app-builder-edit-grid--pages">
              <EditorField label="参数标识">
                {(labelId) => (
                  <Input
                    aria-labelledby={labelId}
                    value={param.key}
                    placeholder="如 device_id"
                    onChange={(key) => {
                      const nextKey = key.trim();
                      update({
                        params: params.map((item, index) => (index === paramIndex ? { ...item, key: nextKey } : item)),
                        bindings: bindings.map((binding) =>
                          binding.param === param.key ? { ...binding, param: nextKey } : binding,
                        ),
                      });
                    }}
                  />
                )}
              </EditorField>
              <EditorField label="参数名称">
                {(labelId) => (
                  <Input
                    aria-labelledby={labelId}
                    value={param.label}
                    placeholder="如 当前设备"
                    onChange={(label) =>
                      update({
                        params: params.map((item, index) => (index === paramIndex ? { ...item, label } : item)),
                      })
                    }
                  />
                )}
              </EditorField>
              <EditorField label="参数类型">
                {(labelId) => (
                  <Select
                    aria-labelledby={labelId}
                    value={param.type}
                    optionList={PAGE_PARAM_TYPE_OPTIONS}
                    onChange={(value) => {
                      const type = enumValueOf(APP_BUILDER_PAGE_PARAM_TYPES, value) as
                        | AppBuilderPageParamType
                        | undefined;
                      if (!type) return;
                      update({
                        params: params.map((item, index) => {
                          if (index !== paramIndex) return item;
                          const next: AppBuilderPageParam = {
                            key: item.key,
                            label: item.label,
                            type,
                            ...(item.required ? { required: true } : {}),
                          };
                          if (type === 'enum') next.options = item.options ?? [];
                          if (type === 'record') next.model = item.model ?? model?.key ?? '';
                          return next;
                        }),
                      });
                    }}
                  />
                )}
              </EditorField>
              {param.type === 'enum' && (
                <EditorField label="枚举选项">
                  {(labelId) => (
                    <EnumOptionsInput
                      labelId={labelId}
                      value={param.options ?? []}
                      onChange={(options) =>
                        update({
                          params: params.map((item, index) => (index === paramIndex ? { ...item, options } : item)),
                        })
                      }
                    />
                  )}
                </EditorField>
              )}
              {param.type === 'record' && (
                <EditorField label="引用模型">
                  {(labelId) => (
                    <Select
                      aria-labelledby={labelId}
                      value={param.model || undefined}
                      placeholder="选择记录模型"
                      optionList={definition.models.map((item) => ({
                        value: item.key,
                        label: `${item.label || item.key}（${item.key}）`,
                      }))}
                      onChange={(value) =>
                        update({
                          params: params.map((item, index) =>
                            index === paramIndex
                              ? { ...item, model: typeof value === 'string' ? value : undefined }
                              : item,
                          ),
                        })
                      }
                    />
                  )}
                </EditorField>
              )}
              <EditorField label="必填">
                {() => (
                  <Checkbox
                    checked={Boolean(param.required)}
                    onChange={(event) =>
                      update({
                        params: params.map((item, index) =>
                          index === paramIndex ? { ...item, required: event.target.checked ? true : undefined } : item,
                        ),
                      })
                    }
                  >
                    必须提供
                  </Checkbox>
                )}
              </EditorField>
            </div>
          </div>
        ))
      )}
      {params.length > 0 && (
        <div className="app-builder-editor">
          <div className="app-builder-section-head">
            <h5 className="app-builder-section-title">目标表单字段绑定</h5>
          </div>
          {bindings.length === 0 ? (
            <Typography.Text className="app-builder-editor-empty" type="tertiary">
              每个页面参数至少绑定一个目标字段后才能发布
            </Typography.Text>
          ) : (
            bindings.map((binding, bindingIndex) => (
              <div key={bindingIndex} className="app-builder-edit-row">
                <div className="app-builder-edit-grid app-builder-edit-grid--pages">
                  <EditorField label="页面参数">
                    {(labelId) => (
                      <Select
                        aria-labelledby={labelId}
                        value={binding.param || undefined}
                        placeholder="选择参数"
                        optionList={params.map((param) => ({
                          value: param.key,
                          label: `${param.label || param.key}（${param.key}）`,
                        }))}
                        onChange={(value) =>
                          update({
                            bindings: bindings.map((item, index) =>
                              index === bindingIndex
                                ? { ...item, param: typeof value === 'string' ? value : '' }
                                : item,
                            ),
                          })
                        }
                      />
                    )}
                  </EditorField>
                  <EditorField label="目标字段">
                    {(labelId) => (
                      <Select
                        aria-labelledby={labelId}
                        value={binding.field || undefined}
                        placeholder="选择当前模型字段"
                        optionList={(model?.fields ?? []).map((field) => ({
                          value: field.key,
                          label: `${field.label || field.key}（${field.type}）`,
                        }))}
                        onChange={(value) =>
                          update({
                            bindings: bindings.map((item, index) =>
                              index === bindingIndex
                                ? { ...item, field: typeof value === 'string' ? value : '' }
                                : item,
                            ),
                          })
                        }
                      />
                    )}
                  </EditorField>
                </div>
                <EditorRemoveButton
                  label="删除字段绑定"
                  onClick={() => update({ bindings: bindings.filter((_, index) => index !== bindingIndex) })}
                />
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
