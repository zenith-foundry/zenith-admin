import { useCallback } from 'react';
import { Button, Checkbox, Empty, Input, Select, Typography } from '@douyinfe/semi-ui';
import { Plus, Trash2 } from 'lucide-react';
import { enumValueOf } from '@zenith/shared/core';
import {
  APP_BUILDER_FIELD_TYPES,
  type AppBuilderDefinition,
  type AppBuilderField,
  type AppBuilderFieldType,
  type AppBuilderModel,
} from '@zenith/shared/app-builder';
import {
  FIELD_TYPE_OPTIONS,
  createStarterField,
  createStarterModel,
  removeFormFieldReference,
  removeModel,
  removeModelField,
  renameFormFieldReference,
  renameModelKey,
  updateModelField,
  withModel,
} from './definition-utils';
import { EditorField, EditorRemoveButton, EnumOptionsInput, confirmRemove, modelOptions } from './editor-shared';

function ModelSection({
  definition,
  model,
  modelIndex,
  onChange,
}: Readonly<{
  definition: AppBuilderDefinition;
  model: AppBuilderModel;
  modelIndex: number;
  onChange: (next: AppBuilderDefinition) => void;
}>) {
  const updateModel = useCallback(
    (updater: (current: AppBuilderModel) => AppBuilderModel) => {
      onChange(withModel(definition, modelIndex, updater));
    },
    [definition, modelIndex, onChange],
  );

  const updateField = (fieldIndex: number, patch: Partial<AppBuilderField>) => {
    const previousKey = model.fields[fieldIndex]?.key;
    const nextModel = updateModelField(model, fieldIndex, patch);
    const nextFieldKey = nextModel.fields[fieldIndex]?.key;
    const nextDefinition = withModel(definition, modelIndex, () => nextModel);
    onChange(
      previousKey !== undefined && nextFieldKey !== undefined && previousKey !== nextFieldKey
        ? renameFormFieldReference(nextDefinition, model.key, previousKey, nextFieldKey)
        : nextDefinition,
    );
  };

  const addField = () => {
    const field = createStarterField(model);
    updateModel((current) => ({
      ...current,
      fields: [...current.fields, field],
      views: current.views.map((view) =>
        view.columns.includes(field.key) ? view : { ...view, columns: [...view.columns, field.key] },
      ),
      policies: current.policies.map((policy) => ({
        ...policy,
        readFields: policy.readFields.includes(field.key) ? policy.readFields : [...policy.readFields, field.key],
        writeFields: policy.writeFields.includes(field.key) ? policy.writeFields : [...policy.writeFields, field.key],
      })),
    }));
  };

  const removeField = (fieldIndex: number) => {
    const field = model.fields[fieldIndex];
    if (!field) return;
    confirmRemove(
      '删除字段',
      `删除字段「${field.label || field.key}」后，视图、策略与动作中的引用会同步清理，确认删除？`,
      () => {
        const nextModel = removeModelField(model, fieldIndex);
        const nextDefinition = withModel(definition, modelIndex, () => nextModel);
        onChange(removeFormFieldReference(nextDefinition, model.key, field.key));
      },
    );
  };

  return (
    <section className="zx-panel app-builder-editor-section">
      <div className="app-builder-section-head">
        <h3 className="app-builder-section-title">{model.label || '未命名模型'}</h3>
        <Button
          theme="borderless"
          type="danger"
          size="small"
          icon={<Trash2 size={14} />}
          onClick={() =>
            confirmRemove(
              '删除模型',
              `删除模型「${model.label || model.key}」会同时移除其字段、视图、策略与动作，确认删除？`,
              () => {
                onChange(removeModel(definition, modelIndex));
              },
            )
          }
        >
          删除模型
        </Button>
      </div>
      <div className="app-builder-model-details">
        <EditorField label="模型标识">
          {(labelId) => (
            <Input
              aria-labelledby={labelId}
              value={model.key}
              placeholder="如 device"
              onChange={(value) => onChange(renameModelKey(definition, modelIndex, value.trim()))}
            />
          )}
        </EditorField>
        <EditorField label="模型名称">
          {(labelId) => (
            <Input
              aria-labelledby={labelId}
              value={model.label}
              placeholder="如 设备台账"
              onChange={(value) => updateModel((current) => ({ ...current, label: value }))}
            />
          )}
        </EditorField>
        <Typography.Text size="small" type="tertiary">
          视图 {model.views.length} · 策略 {model.policies.length} · 动作 {model.actions.length}
        </Typography.Text>
      </div>

      <div className="app-builder-section-head">
        <h4 className="app-builder-section-title">
          字段{' '}
          <Typography.Text size="small" type="tertiary">
            {model.fields.length}
          </Typography.Text>
        </h4>
        <Button size="small" theme="light" icon={<Plus size={14} />} onClick={addField}>
          添加字段
        </Button>
      </div>
      {model.fields.length === 0 ? (
        <Typography.Text className="app-builder-editor-empty" type="tertiary">
          还没有字段
        </Typography.Text>
      ) : (
        <div className="app-builder-fields">
          <div className="app-builder-field-row app-builder-field-row--head" aria-hidden="true">
            <span>字段键</span>
            <span>字段名称</span>
            <span>字段类型</span>
            <span>字段约束</span>
            <span>类型配置</span>
          </div>
          {model.fields.map((field, fieldIndex) => (
            <div key={fieldIndex} className="app-builder-field-row">
              <EditorField label="字段键">
                {(labelId) => (
                  <Input
                    value={field.key}
                    placeholder="字段键，如 name"
                    aria-labelledby={labelId}
                    onChange={(value) => updateField(fieldIndex, { key: value.trim() })}
                  />
                )}
              </EditorField>
              <EditorField label="字段名称">
                {(labelId) => (
                  <Input
                    value={field.label}
                    placeholder="字段名称"
                    aria-labelledby={labelId}
                    onChange={(value) => updateField(fieldIndex, { label: value })}
                  />
                )}
              </EditorField>
              <EditorField label="字段类型">
                {(labelId) => (
                  <Select
                    value={field.type}
                    optionList={FIELD_TYPE_OPTIONS}
                    aria-labelledby={labelId}
                    onChange={(value) => {
                      const type = enumValueOf(APP_BUILDER_FIELD_TYPES, value) as AppBuilderFieldType | undefined;
                      if (type) {
                        updateField(fieldIndex, {
                          type,
                          ...(type === 'enum' ? { options: field.options?.length ? field.options : ['选项1'] } : {}),
                          ...(type === 'relation' ? { targetModel: field.targetModel || '' } : {}),
                        });
                      }
                    }}
                  />
                )}
              </EditorField>

              <div className="app-builder-field-row__meta">
                <Checkbox
                  checked={Boolean(field.required)}
                  onChange={(event) => updateField(fieldIndex, { required: Boolean(event.target.checked) })}
                >
                  必填
                </Checkbox>
                <Checkbox
                  checked={Boolean(field.unique)}
                  onChange={(event) => updateField(fieldIndex, { unique: Boolean(event.target.checked) })}
                >
                  唯一
                </Checkbox>
                <Checkbox
                  checked={Boolean(field.indexed)}
                  onChange={(event) => updateField(fieldIndex, { indexed: Boolean(event.target.checked) || undefined })}
                >
                  索引
                </Checkbox>
              </div>
              {field.type === 'relation' && (
                <div className="app-builder-field-row__extra">
                  <EditorField label="关联目标模型">
                    {(labelId) => (
                      <Select
                        value={field.targetModel || undefined}
                        aria-labelledby={labelId}
                        placeholder="选择关联目标模型"
                        optionList={modelOptions(definition, model.key)}
                        filter
                        onChange={(value) =>
                          updateField(fieldIndex, { targetModel: typeof value === 'string' ? value : '' })
                        }
                      />
                    )}
                  </EditorField>
                </div>
              )}
              {field.type === 'enum' && (
                <div className="app-builder-field-row__extra">
                  <EditorField label="枚举选项">
                    {(labelId) => (
                      <EnumOptionsInput
                        labelId={labelId}
                        value={field.options ?? []}
                        onChange={(options) => updateField(fieldIndex, { options })}
                      />
                    )}
                  </EditorField>
                </div>
              )}
              <EditorRemoveButton label="删除字段" onClick={() => removeField(fieldIndex)} />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export function ModelsEditor({
  definition,
  onChange,
}: Readonly<{
  definition: AppBuilderDefinition;
  onChange: (next: AppBuilderDefinition) => void;
}>) {
  return (
    <div className="app-builder-editor">
      <div className="app-builder-inline-actions">
        <Button
          type="primary"
          icon={<Plus size={14} />}
          onClick={() => onChange({ ...definition, models: [...definition.models, createStarterModel(definition)] })}
        >
          添加模型
        </Button>
      </div>
      {definition.models.length === 0 ? (
        <Empty description="还没有业务模型，点击「添加模型」从空白开始搭建" />
      ) : (
        definition.models.map((model, modelIndex) => (
          <ModelSection
            key={modelIndex}
            definition={definition}
            model={model}
            modelIndex={modelIndex}
            onChange={onChange}
          />
        ))
      )}
    </div>
  );
}
