import { useRef } from 'react';
import { Button, Empty, Form, Tag, Typography } from '@douyinfe/semi-ui';
import type { FormApi } from '@douyinfe/semi-ui/lib/es/form/interface';
import { Pencil, Zap } from 'lucide-react';
import AppModal from '@/components/AppModal';
import AppSideSheet from '@/components/AppSideSheet';
import PageLoading from '@/components/PageLoading';
import DateTimeText from '@/components/DateTimeText';
import { ModalFooter } from '@/components/ModalFooter';
import { createLabelOptionsFromMap } from '@zenith/shared/core';
import type {
  AppBuilderAction,
  AppBuilderField,
  AppBuilderModel,
  AppBuilderRecord,
  AppBuilderRuntime,
} from '@zenith/shared/app-builder';
import { formatDynamicValue } from './definition-utils';
import { useAppBuilderRecords, useAppBuilderRecord } from '@/hooks/queries/app-builder';

const BOOLEAN_FORM_OPTIONS = createLabelOptionsFromMap({ true: '是', false: '否' });

function fieldRules(field: AppBuilderField) {
  const label = field.label || field.key;
  const rules: Array<Record<string, unknown>> = [];
  if (field.required) {
    rules.push({ required: true, message: `请填写${label}` });
  }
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

function targetRequestLabel(
  field: AppBuilderField,
  records: AppBuilderRecord[],
  targetModel: AppBuilderModel | undefined,
) {
  return records.map((record) => {
    const labelField = targetModel?.fields.find((item) => item.key === 'name') ?? targetModel?.fields[0];
    const label = labelField ? formatDynamicValue(record.values[labelField.key]) : '';
    return {
      value: record.id,
      label: label && label !== '—' ? `${label} (#${record.id})` : `#${record.id}`,
    };
  });
}

function RelationSelectField({
  appId,
  field,
  runtime,
}: Readonly<{
  appId: number;
  field: AppBuilderField;
  runtime: AppBuilderRuntime;
}>) {
  const targetModel = runtime.models.find((model) => model.key === field.targetModel);
  const query = useAppBuilderRecords(appId, targetModel?.key ?? '', { page: 1, pageSize: 100 }, Boolean(targetModel));
  if (!targetModel) {
    return (
      <Form.Input field={field.key} label={field.label || field.key} placeholder="目标模型无权访问，请输入记录 ID" />
    );
  }
  return (
    <Form.Select
      field={field.key}
      label={field.label || field.key}
      style={{ width: '100%' }}
      placeholder={`选择${targetModel.label || targetModel.key}`}
      filter
      showClear
      loading={query.isFetching}
      optionList={targetRequestLabel(field, query.data?.list ?? [], targetModel)}
      rules={fieldRules(field)}
    />
  );
}

function RecordFieldControl({
  appId,
  field,
  runtime,
}: Readonly<{
  appId: number;
  field: AppBuilderField;
  runtime: AppBuilderRuntime;
}>) {
  const label = field.label || field.key;
  switch (field.type) {
    case 'integer':
      return (
        <Form.InputNumber
          field={field.key}
          label={label}
          precision={0}
          style={{ width: '100%' }}
          placeholder="请输入整数"
          rules={fieldRules(field)}
        />
      );
    case 'decimal':
      return <Form.Input field={field.key} label={label} placeholder="如 12.50" rules={fieldRules(field)} />;
    case 'date':
      return <Form.Input field={field.key} label={label} placeholder="YYYY-MM-DD" rules={fieldRules(field)} />;
    case 'boolean':
      return (
        <Form.Select
          field={field.key}
          label={label}
          style={{ width: '100%' }}
          placeholder="请选择"
          showClear
          optionList={BOOLEAN_FORM_OPTIONS}
          rules={fieldRules(field)}
        />
      );
    case 'enum':
      return (
        <Form.Select
          field={field.key}
          label={label}
          style={{ width: '100%' }}
          placeholder="请选择"
          showClear
          optionList={(field.options ?? []).map((option) => ({ value: option, label: option }))}
          rules={fieldRules(field)}
        />
      );
    case 'relation':
      return <RelationSelectField appId={appId} field={field} runtime={runtime} />;
    case 'text':
    default:
      return <Form.Input field={field.key} label={label} placeholder={`请输入${label}`} rules={fieldRules(field)} />;
  }
}

export interface RecordFormModalProps {
  readonly appId: number;
  readonly model: AppBuilderModel;
  readonly runtime: AppBuilderRuntime;
  readonly fields: AppBuilderField[];
  readonly initialValues: Record<string, unknown>;
  readonly title: string;
  readonly okText: string;
  readonly submitting: boolean;
  readonly onCancel: () => void;
  readonly onSubmit: (values: Record<string, unknown>) => Promise<void>;
}

/**
 * 运行时动态记录表单：字段来自已发布模型，列数不固定，因此不走 useEditModal 的静态表单壳。
 */
export function RecordFormModal({
  appId,
  model,
  runtime,
  fields,
  initialValues,
  title,
  okText,
  submitting,
  onCancel,
  onSubmit,
}: Readonly<RecordFormModalProps>) {
  const formApiRef = useRef<FormApi | null>(null);

  const handleOk = async () => {
    let values: Record<string, unknown>;
    try {
      values = ((await formApiRef.current?.validate()) as Record<string, unknown> | undefined) ?? {};
    } catch {
      return;
    }
    await onSubmit(values);
  };

  return (
    <AppModal
      title={title}
      visible
      onCancel={onCancel}
      closeOnEsc
      width={640}
      footer={<ModalFooter onCancel={onCancel} onOk={handleOk} okText={okText} loading={submitting} />}
    >
      {fields.length === 0 ? (
        <Empty description={model.actions.length ? '该动作无需填写字段，确认后执行。' : '没有可填写的字段'} />
      ) : (
        <Form
          key={`record-form-${model.key}`}
          getFormApi={(api) => {
            formApiRef.current = api;
          }}
          initValues={initialValues}
          labelPosition="left"
          labelWidth={110}
        >
          <div className="app-builder-form-grid">
            {fields.map((field) => (
              <RecordFieldControl key={field.key} appId={appId} field={field} runtime={runtime} />
            ))}
          </div>
        </Form>
      )}
    </AppModal>
  );
}

export interface RecordDetailSheetProps {
  readonly appId: number;
  readonly model: AppBuilderModel;
  readonly recordId: number;
  readonly fields: AppBuilderField[];
  readonly canUpdate: boolean;
  readonly onClose: () => void;
  readonly onEdit: (record: AppBuilderRecord) => void;
  readonly onAction: (action: AppBuilderAction, record: AppBuilderRecord) => void;
}

export function RecordDetailSheet({
  appId,
  model,
  recordId,
  fields,
  canUpdate,
  onClose,
  onEdit,
  onAction,
}: Readonly<RecordDetailSheetProps>) {
  const query = useAppBuilderRecord(appId, model.key, recordId);
  const record = query.data;

  return (
    <AppSideSheet
      title={`${model.label || model.key} 记录 #${recordId}`}
      visible
      onCancel={onClose}
      width={580}
      footer={null}
    >
      {query.isLoading || !record ? (
        query.isLoading ? (
          <PageLoading inline />
        ) : (
          <Empty description="记录不存在或无权访问" />
        )
      ) : (
        <div className="app-builder-model-section">
          <div className="app-builder-inline-actions">
            <Tag size="small">ID #{record.id}</Tag>
            <Tag size="small">修订 #{record.revision}</Tag>
            {(canUpdate || model.actions.length > 0) && (
              <div className="app-builder-inline-actions">
                {canUpdate && (
                  <Button size="small" icon={<Pencil size={14} />} onClick={() => onEdit(record)}>
                    编辑记录
                  </Button>
                )}
                {model.actions.map((action) => (
                  <Button
                    key={action.key}
                    size="small"
                    theme="light"
                    type={action.approval ? 'primary' : 'tertiary'}
                    icon={<Zap size={14} />}
                    onClick={() => onAction(action, record)}
                  >
                    {action.label || action.key}
                    {action.approval ? '（审批）' : ''}
                  </Button>
                ))}
              </div>
            )}
          </div>
          <div className="app-builder-detail-grid">
            {fields.map((field) => (
              <div key={field.key} className="app-builder-detail-item">
                <span className="app-builder-detail-item__label">{field.label || field.key}</span>
                <span className="app-builder-detail-item__value">{formatDynamicValue(record.values[field.key])}</span>
              </div>
            ))}
          </div>
          <Typography.Text type="tertiary" size="small">
            创建于 <DateTimeText value={record.createdAt} />
            ，更新于 <DateTimeText value={record.updatedAt} />
          </Typography.Text>
        </div>
      )}
    </AppSideSheet>
  );
}
