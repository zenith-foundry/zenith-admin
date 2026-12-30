import { useCallback } from 'react';
import { Button, Checkbox, Empty, Input, Select, Tag, Typography } from '@douyinfe/semi-ui';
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
  removeModelField,
  renameModelKey,
  updateModelField,
  withModel,
} from './definition-utils';
import { EnumOptionsInput, confirmRemove, modelOptions } from './editor-shared';

function ModelCard({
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
    updateModel((current) => updateModelField(current, fieldIndex, patch));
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
        updateModel((current) => removeModelField(current, fieldIndex));
      },
    );
  };

  return (
    <div className="app-builder-item-card">
      <div className="app-builder-item-card__head">
        <Typography.Text strong>模型 {modelIndex + 1}</Typography.Text>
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
                onChange({ ...definition, models: definition.models.filter((_, index) => index !== modelIndex) });
              },
            )
          }
        >
          删除模型
        </Button>
      </div>
      <div className="app-builder-row">
        <div>
          <Typography.Text size="small" type="tertiary">
            模型标识
          </Typography.Text>
          <Input
            value={model.key}
            placeholder="如 device"
            onChange={(value) => onChange(renameModelKey(definition, modelIndex, value.trim()))}
          />
        </div>
        <div>
          <Typography.Text size="small" type="tertiary">
            模型名称
          </Typography.Text>
          <Input
            value={model.label}
            placeholder="如 设备台账"
            onChange={(value) => updateModel((current) => ({ ...current, label: value }))}
          />
        </div>
        <div>
          <Typography.Text size="small" type="tertiary">
            已配置
          </Typography.Text>
          <div className="app-builder-inline-actions">
            <Tag size="small">字段 {model.fields.length}</Tag>
            <Tag size="small">视图 {model.views.length}</Tag>
            <Tag size="small">策略 {model.policies.length}</Tag>
            <Tag size="small">动作 {model.actions.length}</Tag>
          </div>
        </div>
      </div>

      <div className="app-builder-item-card__head">
        <Typography.Text strong>字段</Typography.Text>
        <Button size="small" theme="light" icon={<Plus size={14} />} onClick={addField}>
          添加字段
        </Button>
      </div>
      {model.fields.length === 0 ? (
        <Empty description="还没有字段，先添加一个字段" />
      ) : (
        model.fields.map((field, fieldIndex) => (
          <div key={fieldIndex} className="app-builder-item-card">
            <div className="app-builder-field-row">
              <Input
                value={field.key}
                placeholder="字段键，如 name"
                aria-label="字段键"
                onChange={(value) => updateField(fieldIndex, { key: value.trim() })}
              />
              <Input
                value={field.label}
                placeholder="字段名称"
                aria-label="字段名称"
                onChange={(value) => updateField(fieldIndex, { label: value })}
              />
              <Select
                value={field.type}
                style={{ width: '100%' }}
                optionList={FIELD_TYPE_OPTIONS}
                aria-label="字段类型"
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
              <Button
                theme="borderless"
                type="danger"
                icon={<Trash2 size={14} />}
                aria-label="删除字段"
                onClick={() => removeField(fieldIndex)}
              />
            </div>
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
              {field.type === 'relation' && (
                <div className="app-builder-field-row__extra">
                  <Select
                    value={field.targetModel || undefined}
                    style={{ width: '100%' }}
                    placeholder="选择关联目标模型"
                    optionList={modelOptions(definition, model.key)}
                    filter
                    onChange={(value) =>
                      updateField(fieldIndex, { targetModel: typeof value === 'string' ? value : '' })
                    }
                  />
                </div>
              )}
              {field.type === 'enum' && (
                <div className="app-builder-field-row__extra">
                  <EnumOptionsInput
                    value={field.options ?? []}
                    onChange={(options) => updateField(fieldIndex, { options })}
                  />
                </div>
              )}
            </div>
          </div>
        ))
      )}
    </div>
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
    <div className="app-builder-model-section">
      <div className="app-builder-inline-actions">
        <Button
          type="primary"
          icon={<Plus size={14} />}
          onClick={() => onChange({ ...definition, models: [...definition.models, createStarterModel(definition)] })}
        >
          添加模型
        </Button>
        <Typography.Text type="tertiary" size="small">
          每个模型包含字段、视图、权限策略和业务动作；修改后记得保存草稿。
        </Typography.Text>
      </div>
      {definition.models.length === 0 ? (
        <Empty description="还没有业务模型，点击「添加模型」从空白开始搭建" />
      ) : (
        definition.models.map((model, modelIndex) => (
          <ModelCard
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
