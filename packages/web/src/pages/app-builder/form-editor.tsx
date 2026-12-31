import { Button, Checkbox, Empty, Input, InputNumber, Select, Typography } from '@douyinfe/semi-ui';
import { Plus } from 'lucide-react';
import { enumValueOf } from '@zenith/shared/core';
import {
  APP_BUILDER_FORM_OPERATIONS,
  type AppBuilderActionInput,
  type AppBuilderDefinition,
  type AppBuilderField,
  type AppBuilderForm,
  type AppBuilderFormField,
  type AppBuilderFormOperation,
} from '@zenith/shared/app-builder';
import { ACTION_MODE_LABELS } from './action-utils';
import { FORM_OPERATION_OPTIONS, createStarterForm, createStarterFormField, removeForm } from './definition-utils';
import {
  EditorField,
  EditorRemoveButton,
  asStringArray,
  confirmRemove,
  modelOptions,
  useAppBuilderRoleOptions,
} from './editor-shared';

function defaultText(value: AppBuilderFormField['defaultValue']): string {
  if (value === undefined || value === null) return '';
  return String(value);
}

function parseDefaultValue(field: AppBuilderField, raw: string): AppBuilderFormField['defaultValue'] {
  const text = raw.trim();
  if (!text) return undefined;
  if (field.type === 'integer' || field.type === 'relation') {
    if (/^-?\d+$/.test(text)) return Number(text);
    return text;
  }
  if (field.type === 'decimal' || field.type === 'date' || field.type === 'text') return text;
  return text;
}

function DefaultValueControl({
  field,
  value,
  disabled,
  onChange,
}: Readonly<{
  field: AppBuilderField;
  value: AppBuilderFormField['defaultValue'];
  disabled: boolean;
  onChange: (value: AppBuilderFormField['defaultValue']) => void;
}>) {
  if (field.type === 'boolean') {
    return (
      <Select
        disabled={disabled}
        showClear
        placeholder="无默认值"
        value={value === undefined || value === null ? undefined : String(value)}
        optionList={[
          { value: 'true', label: '是' },
          { value: 'false', label: '否' },
        ]}
        onChange={(next) => onChange(next === undefined ? undefined : next === 'true')}
      />
    );
  }
  if (field.type === 'enum') {
    return (
      <Select
        disabled={disabled}
        showClear
        placeholder="无默认值"
        value={typeof value === 'string' ? value : undefined}
        optionList={(field.options ?? []).map((option) => ({ value: option, label: option }))}
        onChange={(next) => onChange(typeof next === 'string' ? next : undefined)}
      />
    );
  }
  return (
    <Input
      disabled={disabled}
      value={value === null || value === undefined ? '' : defaultText(value)}
      placeholder="无默认值"
      onChange={(next) => onChange(parseDefaultValue(field, next))}
    />
  );
}

function actionInputAsField(input: AppBuilderActionInput): AppBuilderField {
  if (input.type === 'record') {
    return {
      key: input.key,
      label: input.label,
      type: 'relation',
      targetModel: input.model,
    };
  }
  return {
    key: input.key,
    label: input.label,
    type: input.type,
    ...(input.options ? { options: input.options } : {}),
  };
}

function FormFieldRow({
  sourceField,
  formField,
  onUpdate,
  onRemove,
}: Readonly<{
  sourceField: AppBuilderField | undefined;
  formField: AppBuilderFormField;
  onUpdate: (patch: Partial<AppBuilderFormField>) => void;
  onRemove: () => void;
}>) {
  return (
    <div className="app-builder-form-field-row">
      <div className="app-builder-form-field-row__key">
        <Typography.Text strong>{sourceField?.label || formField.key}</Typography.Text>
        <Typography.Text type="tertiary" size="small">
          {formField.key} · {sourceField?.type ?? '未知类型'}
        </Typography.Text>
      </div>
      <EditorField label="显示名">
        {(labelId) => (
          <Input
            aria-labelledby={labelId}
            value={formField.label}
            placeholder="表单显示名"
            onChange={(label) => onUpdate({ label })}
          />
        )}
      </EditorField>
      <EditorField label="顺序">
        {(labelId) => (
          <InputNumber
            aria-labelledby={labelId}
            min={0}
            precision={0}
            value={formField.order}
            style={{ width: '100%' }}
            onChange={(value) => {
              const order = typeof value === 'number' ? value : Number(value);
              onUpdate({ order: Number.isFinite(order) && order >= 0 ? Math.trunc(order) : 0 });
            }}
          />
        )}
      </EditorField>
      <EditorField label="分组">
        {(labelId) => (
          <Input
            aria-labelledby={labelId}
            value={formField.group ?? ''}
            placeholder="可选，如 基本信息"
            onChange={(group) => onUpdate({ group: group.trim() ? group : undefined })}
          />
        )}
      </EditorField>
      <EditorField label="默认值">
        {(labelId) => (
          <div aria-labelledby={labelId}>
            <DefaultValueControl
              field={
                sourceField ?? {
                  key: formField.key,
                  label: formField.label,
                  type: 'text',
                }
              }
              value={formField.defaultValue}
              disabled={!sourceField}
              onChange={(defaultValue) => onUpdate({ defaultValue })}
            />
          </div>
        )}
      </EditorField>
      <div className="app-builder-form-field-row__flags">
        <Checkbox checked={formField.hidden} onChange={(event) => onUpdate({ hidden: Boolean(event.target.checked) })}>
          隐藏
        </Checkbox>
        <Checkbox
          checked={formField.readOnly}
          onChange={(event) => onUpdate({ readOnly: Boolean(event.target.checked) })}
        >
          只读
        </Checkbox>
        <Checkbox
          checked={formField.required}
          onChange={(event) => onUpdate({ required: Boolean(event.target.checked) })}
        >
          必填
        </Checkbox>
      </div>
      <EditorRemoveButton label="移除表单字段" onClick={onRemove} />
    </div>
  );
}

function FormSection({
  definition,
  form,
  formIndex,
  onChange,
}: Readonly<{
  definition: AppBuilderDefinition;
  form: AppBuilderForm;
  formIndex: number;
  onChange: (next: AppBuilderDefinition) => void;
}>) {
  const roles = useAppBuilderRoleOptions(definition);
  const model = definition.models.find((item) => item.key === form.model);
  const action = model?.actions.find((item) => item.key === form.actionKey);

  const updateForm = (updater: (current: AppBuilderForm) => AppBuilderForm) => {
    onChange({
      ...definition,
      forms: definition.forms.map((item, index) => (index === formIndex ? updater(item) : item)),
    });
  };

  const fieldsForModel = (nextModel: AppBuilderDefinition['models'][number] | undefined): AppBuilderFormField[] =>
    (nextModel?.fields ?? []).map((field, index) => createStarterFormField(field, index + 1));

  const fieldsForAction = (
    nextModel: AppBuilderDefinition['models'][number] | undefined,
    actionKey: string | undefined,
  ): AppBuilderFormField[] => {
    const nextAction = nextModel?.actions.find((item) => item.key === actionKey);
    if (!nextAction) return [];
    return nextAction.inputs.map((input, index) => {
      const starter = createStarterFormField(actionInputAsField(input), index + 1);
      return {
        ...starter,
        required: Boolean(input.required),
        ...(input.defaultValue !== undefined ? { defaultValue: input.defaultValue } : {}),
      };
    });
  };

  const changeModel = (modelKey: string) => {
    const nextModel = definition.models.find((item) => item.key === modelKey);
    updateForm((current) => ({
      ...current,
      model: modelKey,
      actionKey: current.operation === 'action' ? nextModel?.actions[0]?.key : current.actionKey,
      fields:
        current.operation === 'action'
          ? fieldsForAction(nextModel, nextModel?.actions[0]?.key)
          : fieldsForModel(nextModel),
    }));
  };

  const changeOperation = (operation: AppBuilderFormOperation) => {
    updateForm((current) => {
      if (operation === 'action') {
        const actionKey = model?.actions[0]?.key;
        return {
          ...current,
          operation,
          actionKey,
          fields: fieldsForAction(model, actionKey),
        };
      }
      return {
        ...current,
        operation,
        actionKey: undefined,
        fields: current.fields.length ? current.fields : fieldsForModel(model),
      };
    });
  };

  const changeAction = (actionKey: string | undefined) => {
    updateForm((current) => ({
      ...current,
      actionKey,
      fields: fieldsForAction(model, actionKey),
    }));
  };

  const sourceFields =
    form.operation === 'action' ? (action?.inputs ?? []).map(actionInputAsField) : (model?.fields ?? []);
  const sourceFieldByKey = new Map(sourceFields.map((field) => [field.key, field]));
  const addableFields = sourceFields.filter((field) => !form.fields.some((formField) => formField.key === field.key));

  return (
    <section className="zx-panel app-builder-editor-section">
      <div className="app-builder-section-head">
        <h3 className="app-builder-section-title">
          {form.label || '未命名表单'}
          <Typography.Text type="tertiary" size="small">
            {form.key} · {model?.label || form.model}
          </Typography.Text>
        </h3>
        <EditorRemoveButton
          label="删除表单"
          onClick={() =>
            confirmRemove('删除表单', `删除表单「${form.label || form.key}」并清理页面引用，确认删除？`, () => {
              onChange(removeForm(definition, formIndex));
            })
          }
        />
      </div>
      <div className="app-builder-edit-grid app-builder-edit-grid--forms">
        <EditorField label="表单标识">
          {(labelId) => (
            <Input
              aria-labelledby={labelId}
              value={form.key}
              placeholder="如 device_create"
              onChange={(key) => updateForm((current) => ({ ...current, key: key.trim() }))}
            />
          )}
        </EditorField>
        <EditorField label="表单名称">
          {(labelId) => (
            <Input
              aria-labelledby={labelId}
              value={form.label}
              placeholder="如 新建设备"
              onChange={(label) => updateForm((current) => ({ ...current, label }))}
            />
          )}
        </EditorField>
        <EditorField label="所属模型">
          {(labelId) => (
            <Select
              aria-labelledby={labelId}
              filter
              value={form.model || undefined}
              placeholder="选择模型"
              optionList={modelOptions(definition, form.model)}
              onChange={(value) => {
                if (typeof value === 'string') changeModel(value);
              }}
            />
          )}
        </EditorField>
        <EditorField label="绑定操作">
          {(labelId) => (
            <Select
              aria-labelledby={labelId}
              value={form.operation}
              optionList={FORM_OPERATION_OPTIONS}
              onChange={(value) => {
                const operation = enumValueOf(APP_BUILDER_FORM_OPERATIONS, value) as
                  | AppBuilderFormOperation
                  | undefined;
                if (operation) changeOperation(operation);
              }}
            />
          )}
        </EditorField>
        {form.operation === 'action' && (
          <EditorField label="业务动作">
            {(labelId) => (
              <Select
                aria-labelledby={labelId}
                value={form.actionKey || undefined}
                placeholder="选择动作"
                optionList={(model?.actions ?? []).map((item) => ({
                  value: item.key,
                  label: `${item.label || item.key}（${ACTION_MODE_LABELS[item.mode]}）`,
                }))}
                onChange={(value) => changeAction(typeof value === 'string' ? value : undefined)}
              />
            )}
          </EditorField>
        )}
        <EditorField label="可用角色">
          {(labelId) => (
            <Select
              aria-labelledby={labelId}
              multiple
              filter
              showClear
              maxTagCount={3}
              showRestTagsPopover
              placeholder="留空表示所有角色"
              value={form.roles ?? []}
              optionList={roles}
              onChange={(value) => {
                const next = asStringArray(value);
                updateForm((current) => ({ ...current, roles: next.length ? next : undefined }));
              }}
            />
          )}
        </EditorField>
      </div>

      <div className="app-builder-section-head">
        <h4 className="app-builder-section-title">
          {form.operation === 'action' ? '动作输入' : '表单字段'}
          <Typography.Text type="tertiary" size="small">
            {form.fields.length}
          </Typography.Text>
        </h4>
        <Select
          style={{ width: 200 }}
          value={undefined}
          disabled={!model || addableFields.length === 0}
          placeholder={form.operation === 'action' ? '添加动作输入' : '添加模型字段'}
          optionList={addableFields.map((field) => ({
            value: field.key,
            label: `${field.label || field.key}（${field.key}）`,
          }))}
          onChange={(value) => {
            if (typeof value !== 'string') return;
            const field = sourceFieldByKey.get(value);
            if (!field) return;
            updateForm((current) => ({
              ...current,
              fields: [
                ...current.fields,
                createStarterFormField(field, current.fields.reduce((max, item) => Math.max(max, item.order), 0) + 1),
              ],
            }));
          }}
        />
      </div>
      {form.fields.length === 0 ? (
        <Typography.Text className="app-builder-editor-empty" type="tertiary">
          {form.operation === 'action'
            ? action?.inputs.length
              ? '还没有表单输入，请从动作输入添加'
              : '该动作未声明输入，提交后直接执行步骤'
            : '还没有表单字段，请从模型字段添加'}
        </Typography.Text>
      ) : (
        <div className="app-builder-form-fields">
          {form.fields.map((formField, fieldIndex) => (
            <FormFieldRow
              key={`${formField.key}-${fieldIndex}`}
              sourceField={sourceFieldByKey.get(formField.key)}
              formField={formField}
              onUpdate={(patch) =>
                updateForm((current) => ({
                  ...current,
                  fields: current.fields.map((item, index) => (index === fieldIndex ? { ...item, ...patch } : item)),
                }))
              }
              onRemove={() =>
                updateForm((current) => ({
                  ...current,
                  fields: current.fields.filter((_, index) => index !== fieldIndex),
                }))
              }
            />
          ))}
        </div>
      )}
    </section>
  );
}

export function FormsEditor({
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
          disabled={definition.models.length === 0}
          onClick={() => onChange({ ...definition, forms: [...definition.forms, createStarterForm(definition)] })}
        >
          添加表单
        </Button>
        <Typography.Text type="tertiary" size="small">
          表单字段只控制录入界面与校验提示；模型字段约束与数据权限在运行与提交时继续生效。
        </Typography.Text>
      </div>
      {definition.forms.length === 0 ? (
        <Empty description="还没有表单，点击「添加表单」为模型配置新增、编辑或业务动作表单" />
      ) : (
        definition.forms.map((form, formIndex) => (
          <FormSection key={formIndex} definition={definition} form={form} formIndex={formIndex} onChange={onChange} />
        ))
      )}
    </div>
  );
}
