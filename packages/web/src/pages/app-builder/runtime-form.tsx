import { useRef, useState } from 'react';
import { Button, Empty, Form, Input, Tag, Toast, Typography } from '@douyinfe/semi-ui';
import type { FormApi } from '@douyinfe/semi-ui/lib/es/form/interface';
import AppModal from '@/components/AppModal';
import { ModalFooter } from '@/components/ModalFooter';
import { createLabelOptionsFromMap } from '@zenith/shared/core';
import type {
  AppBuilderActionInput,
  AppBuilderActionOutcome,
  AppBuilderField,
  AppBuilderForm,
  AppBuilderFormContext,
  AppBuilderFormField,
  AppBuilderModel,
  AppBuilderRecord,
  AppBuilderRuntime,
} from '@zenith/shared/app-builder';
import { useAppBuilderRecords, useSubmitAppBuilderForm } from '@/hooks/queries/app-builder';
import { normalizeRecordFormValues } from './definition-utils';

function actionInputAsRuntimeField(input: AppBuilderActionInput): AppBuilderField {
  if (input.type === 'record') {
    return { key: input.key, label: input.label, type: 'relation', targetModel: input.model };
  }
  return {
    key: input.key,
    label: input.label,
    type: input.type,
    ...(input.options ? { options: input.options } : {}),
  };
}

const BOOLEAN_FORM_OPTIONS = createLabelOptionsFromMap({ true: '是', false: '否' });

function fieldRules(field: AppBuilderField, formField: AppBuilderFormField) {
  const label = formField.label || field.label || field.key;
  const rules: Array<Record<string, unknown>> = [];
  if (formField.required) rules.push({ required: true, message: `请填写${label}` });
  if (field.type === 'date') {
    rules.push({
      validator: (_rule: unknown, value: unknown) =>
        value === undefined ||
        value === null ||
        value === '' ||
        /^\d{4}-\d{2}-\d{2}$/.test(typeof value === 'string' ? value : ''),
      message: `${label}格式应为 YYYY-MM-DD`,
    });
  }
  if (field.type === 'decimal') {
    rules.push({
      validator: (_rule: unknown, value: unknown) =>
        value === undefined ||
        value === null ||
        value === '' ||
        /^-?\d{1,18}(?:\.\d{1,6})?$/.test(
          typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '',
        ),
      message: `${label}应为最多 18 位整数、6 位小数的数字`,
    });
  }
  return rules;
}

function initialValuesForForm(
  form: AppBuilderForm,
  fields: readonly AppBuilderField[],
  record: AppBuilderRecord | undefined,
  fallbackDefaults: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const formField of form.fields) {
    const raw = record
      ? record.values[formField.key]
      : formField.defaultValue !== undefined
        ? formField.defaultValue
        : fallbackDefaults[formField.key];
    if (raw === undefined || raw === null) continue;
    const modelField = fields.find((field) => field.key === formField.key);
    if (modelField?.type === 'boolean') result[formField.key] = raw ? 'true' : 'false';
    else result[formField.key] = raw;
  }
  return result;
}

function RelationSelectField({
  appId,
  runtime,
  modelField,
  formField,
  disabled,
  preview,
}: Readonly<{
  appId: number;
  runtime: AppBuilderRuntime;
  modelField: AppBuilderField;
  formField: AppBuilderFormField;
  disabled: boolean;
  preview: boolean;
}>) {
  const targetModel = runtime.models.find((model) => model.key === modelField.targetModel);
  const query = useAppBuilderRecords(
    appId,
    targetModel?.key ?? '',
    { page: 1, pageSize: 100 },
    Boolean(targetModel) && !preview,
  );
  const label = formField.label || modelField.label || formField.key;
  if (!targetModel) {
    return (
      <Form.Input
        field={formField.key}
        label={label}
        disabled={disabled}
        placeholder="目标模型无访问权限，请输入记录 ID"
        rules={fieldRules(modelField, formField)}
      />
    );
  }
  const options = (query.data?.list ?? []).map((record) => {
    const labelField = targetModel.fields.find((item) => item.key === 'name') ?? targetModel.fields[0];
    const text = labelField ? String(record.values[labelField.key] ?? '') : '';
    return { value: record.id, label: text ? `${text} (#${record.id})` : `#${record.id}` };
  });
  return (
    <Form.Select
      field={formField.key}
      label={label}
      disabled={disabled}
      style={{ width: '100%' }}
      placeholder={`选择${targetModel.label || targetModel.key}`}
      filter
      showClear
      loading={query.isFetching}
      optionList={options}
      rules={fieldRules(modelField, formField)}
    />
  );
}

function FieldControl({
  appId,
  runtime,
  modelField,
  formField,
  preview,
}: Readonly<{
  appId: number;
  runtime: AppBuilderRuntime;
  modelField: AppBuilderField;
  formField: AppBuilderFormField;
  preview: boolean;
}>) {
  const label = formField.label || modelField.label || formField.key;
  const disabled = formField.readOnly;
  const rules = fieldRules(modelField, formField);
  switch (modelField.type) {
    case 'integer':
      return (
        <Form.InputNumber
          field={formField.key}
          label={label}
          disabled={disabled}
          precision={0}
          style={{ width: '100%' }}
          placeholder="请输入整数"
          rules={rules}
        />
      );
    case 'decimal':
      return (
        <Form.Input field={formField.key} label={label} disabled={disabled} placeholder="如 12.50" rules={rules} />
      );
    case 'date':
      return (
        <Form.Input field={formField.key} label={label} disabled={disabled} placeholder="YYYY-MM-DD" rules={rules} />
      );
    case 'boolean':
      return (
        <Form.Select
          field={formField.key}
          label={label}
          disabled={disabled}
          style={{ width: '100%' }}
          placeholder="请选择"
          showClear
          optionList={BOOLEAN_FORM_OPTIONS}
          rules={rules}
        />
      );
    case 'enum':
      return (
        <Form.Select
          field={formField.key}
          label={label}
          disabled={disabled}
          style={{ width: '100%' }}
          placeholder="请选择"
          showClear
          optionList={(modelField.options ?? []).map((option) => ({ value: option, label: option }))}
          rules={rules}
        />
      );
    case 'relation':
      return (
        <RelationSelectField
          appId={appId}
          runtime={runtime}
          modelField={modelField}
          formField={formField}
          disabled={disabled}
          preview={preview}
        />
      );
    case 'text':
    default:
      return (
        <Form.Input
          field={formField.key}
          label={label}
          disabled={disabled}
          placeholder={`请输入${label}`}
          rules={rules}
        />
      );
  }
}

export interface RuntimeFormContextField {
  readonly fieldKey: string;
  readonly label: string;
  readonly displayValue: string;
}

export interface RuntimeFormProps {
  readonly appId: number;
  readonly runtime: AppBuilderRuntime;
  readonly pageKey: string;
  readonly form: AppBuilderForm;
  readonly model: AppBuilderModel;
  readonly record?: AppBuilderRecord;
  readonly preview?: boolean;
  readonly mode: 'modal' | 'inline';
  readonly contextFields?: readonly RuntimeFormContextField[];
  readonly submitContext?: AppBuilderFormContext;
  readonly onCancel?: () => void;
  readonly onSubmitted?: (outcome: AppBuilderActionOutcome) => void;
}

/** 运行与预览共用的配置表单渲染与提交组件。 */
export function RuntimeForm({
  appId,
  runtime,
  pageKey,
  form,
  model,
  record,
  preview = false,
  mode,
  contextFields,
  submitContext,
  onCancel,
  onSubmitted,
}: Readonly<RuntimeFormProps>) {
  const formApiRef = useRef<FormApi | null>(null);
  const submitForm = useSubmitAppBuilderForm();
  const [formVersion, setFormVersion] = useState(0);
  const boundFieldKeys = new Set((contextFields ?? []).map((field) => field.fieldKey));
  const action = form.operation === 'action' ? model.actions.find((item) => item.key === form.actionKey) : undefined;
  const fieldCatalog =
    form.operation === 'action' ? (action?.inputs ?? []).map(actionInputAsRuntimeField) : model.fields;
  const fallbackDefaults: Record<string, unknown> = {};
  if (action) {
    for (const input of action.inputs) {
      if (input.defaultValue !== undefined) fallbackDefaults[input.key] = input.defaultValue;
    }
  }
  const sortedFields = [...form.fields].sort((left, right) => left.order - right.order);
  const visibleFields = sortedFields.filter((field) => !field.hidden && !boundFieldKeys.has(field.key));
  const editableFields = visibleFields.filter((field) => !field.readOnly);
  const initialValues = initialValuesForForm(form, fieldCatalog, record, fallbackDefaults);
  const title =
    form.operation === 'create'
      ? form.label || '新增记录'
      : form.operation === 'edit'
        ? `${form.label || '编辑记录'}${record ? ` #${record.id}` : ''}`
        : `${form.label || '业务动作'}${record ? ` #${record.id}` : ''}`;
  const okText =
    form.operation === 'create'
      ? '创建'
      : form.operation === 'edit'
        ? '保存'
        : action && action.mode !== 'immediate'
          ? '提交审批'
          : '执行';

  const handleOk = async () => {
    if (preview) {
      Toast.info('预览模式不提交业务数据');
      return;
    }
    if (form.operation !== 'create' && !record) {
      Toast.warning('缺少目标记录，请从列表或详情进入');
      return;
    }
    let rawValues: Record<string, unknown>;
    try {
      rawValues = ((await formApiRef.current?.validate()) as Record<string, unknown> | undefined) ?? {};
    } catch {
      return;
    }
    const values = normalizeRecordFormValues(
      fieldCatalog,
      editableFields.map((field) => field.key),
      rawValues,
    );
    try {
      const outcome = await submitForm.mutateAsync({
        params: { id: appId, formKey: form.key },
        body: {
          pageKey,
          values,
          ...(form.operation === 'create' ? {} : { recordId: record!.id, expectedRevision: record!.revision }),
          ...(submitContext ? { context: submitContext } : {}),
        },
      });
      Toast.success(
        outcome.change
          ? '已提交审批，等待审批人处理'
          : form.operation === 'create'
            ? '记录已创建'
            : form.operation === 'action'
              ? '动作已执行'
              : '已保存',
      );
      if (mode === 'modal') onSubmitted?.(outcome);
      else {
        setFormVersion((value) => value + 1);
        onSubmitted?.(outcome);
      }
    } catch {
      // 请求层统一提示校验或权限错误，保留表单内容
    }
  };

  const contextFieldList = contextFields?.length ? (
    <div className="app-builder-form-context-fields">
      {contextFields.map((field) => (
        <div key={field.fieldKey} className="app-builder-form-context-field">
          <span className="app-builder-form-context-field__label">{field.label}</span>
          <Input value={field.displayValue} disabled aria-label={field.label} />
          <Tag size="small" color="blue">
            上下文绑定
          </Tag>
        </div>
      ))}
    </div>
  ) : null;

  const formBody =
    visibleFields.length === 0 && !contextFieldList ? (
      <Empty description="该表单无需填写字段，确认后执行。" />
    ) : (
      <Form
        key={`${form.key}-${record?.id ?? 'new'}-${formVersion}`}
        getFormApi={(api) => {
          formApiRef.current = api;
        }}
        initValues={initialValues}
        labelPosition="left"
        labelWidth={110}
      >
        {contextFieldList}
        {visibleFields.length > 0 && (
          <div className="app-builder-form-grid">
            {visibleFields.map((formField, index) => {
              const modelField = fieldCatalog.find((field) => field.key === formField.key);
              const groupChanged = Boolean(formField.group) && formField.group !== visibleFields[index - 1]?.group;
              return (
                <div key={`${formField.key}-${index}`} className="app-builder-form-field-wrap">
                  {groupChanged && <div className="app-builder-form-group-title">{formField.group}</div>}
                  {modelField ? (
                    <FieldControl
                      appId={appId}
                      runtime={runtime}
                      modelField={modelField}
                      formField={formField}
                      preview={preview}
                    />
                  ) : (
                    <Typography.Text type="danger">字段「{formField.key}」在当前模型不可用</Typography.Text>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Form>
    );

  if (mode === 'modal') {
    return (
      <AppModal
        title={title}
        visible
        onCancel={onCancel ?? (() => {})}
        closeOnEsc
        width={680}
        footer={
          <ModalFooter
            onCancel={onCancel ?? (() => {})}
            onOk={handleOk}
            okText={preview ? '预览不提交' : okText}
            loading={submitForm.isPending}
            disabled={preview}
            extra={preview ? <Tag color="orange">预览模式</Tag> : undefined}
          />
        }
      >
        {formBody}
      </AppModal>
    );
  }

  return (
    <div className="app-builder-model-section">
      {formBody}
      <div className="app-builder-inline-actions">
        <Button
          type="primary"
          theme="solid"
          loading={submitForm.isPending}
          disabled={preview}
          onClick={() => void handleOk()}
        >
          {preview ? '预览不提交' : okText}
        </Button>
        {preview && <Tag color="orange">预览模式不写入业务数据</Tag>}
      </div>
    </div>
  );
}
