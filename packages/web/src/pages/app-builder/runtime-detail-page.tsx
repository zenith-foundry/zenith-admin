import { useState } from 'react';
import { Button, Empty, Tag, Typography } from '@douyinfe/semi-ui';
import { Pencil, Zap } from 'lucide-react';
import DateTimeText from '@/components/DateTimeText';
import PageLoading from '@/components/PageLoading';
import type {
  AppBuilderForm,
  AppBuilderPage,
  AppBuilderRecord,
  AppBuilderRuntime,
  AppBuilderParentContext,
} from '@zenith/shared/app-builder';
import { useAppBuilderRecord } from '@/hooks/queries/app-builder';
import { formatDynamicValue } from './definition-utils';
import { RuntimeForm } from './runtime-form';
import type { RuntimeOpenPage } from './runtime-navigation';
import { RuntimeRelatedList } from './runtime-related-list';

export interface RuntimeDetailPageProps {
  readonly appId: number;
  readonly runtime: AppBuilderRuntime;
  readonly page: AppBuilderPage;
  readonly preview: boolean;
  readonly recordId: number | undefined;
  readonly parentContext?: AppBuilderParentContext;
  readonly onOpenPage: RuntimeOpenPage;
}

export default function RuntimeDetailPage({
  appId,
  runtime,
  page,
  preview,
  recordId,
  parentContext,
  onOpenPage,
}: Readonly<RuntimeDetailPageProps>) {
  const model = runtime.models.find((item) => item.key === page.model);
  const [formState, setFormState] = useState<AppBuilderForm | null>(null);
  const query = useAppBuilderRecord(appId, model?.key ?? '', preview ? undefined : recordId);

  if (!model) return <Empty description="详情页面缺少可访问的模型" />;
  if (!recordId && !preview) {
    return <Empty description="请从列表页或带 recordId 的链接进入记录详情" />;
  }
  if (!preview && query.isLoading) return <PageLoading inline />;
  if (!preview && (query.isError || !query.data)) {
    return <Empty description="记录不存在或当前账号无权访问" />;
  }

  const record: AppBuilderRecord | undefined = preview ? undefined : query.data;
  const displayForm = runtime.forms.find((form) => form.key === page.formKey);
  const editForm = runtime.forms.find((form) => form.key === page.editFormKey);
  const actionForms = (page.actionFormKeys ?? [])
    .map((key) => runtime.forms.find((form) => form.key === key))
    .filter((form): form is AppBuilderForm => Boolean(form));
  const displayFields = displayForm
    ? [...displayForm.fields]
        .filter((field) => !field.hidden)
        .sort((left, right) => left.order - right.order)
        .map((formField) => ({
          key: formField.key,
          label: formField.label || model.fields.find((field) => field.key === formField.key)?.label || formField.key,
        }))
    : model.fields.map((field) => ({ key: field.key, label: field.label || field.key }));

  return (
    <div className="app-builder-model-section">
      <div className="app-builder-inline-actions">
        <Tag color="blue">{model.label || model.key}</Tag>
        {recordId !== undefined && <Tag>记录 #{recordId}</Tag>}
        {record && <Tag>修订 #{record.revision}</Tag>}
        {preview && <Tag color="orange">预览模式不加载业务记录</Tag>}
        {parentContext && (
          <Button
            size="small"
            theme="borderless"
            onClick={() => onOpenPage(parentContext.parentPageKey, { recordId: parentContext.parentRecordId })}
          >
            返回父记录 #{parentContext.parentRecordId}
          </Button>
        )}
        {(editForm || actionForms.length > 0) && (
          <>
            {editForm && (
              <Button
                size="small"
                icon={<Pencil size={14} />}
                disabled={!preview && !record}
                onClick={() => setFormState(editForm)}
              >
                编辑
              </Button>
            )}
            {actionForms.map((form) => (
              <Button
                key={form.key}
                size="small"
                theme="light"
                icon={<Zap size={14} />}
                disabled={!preview && !record}
                onClick={() => setFormState(form)}
              >
                {form.label || form.key}
              </Button>
            ))}
          </>
        )}
      </div>
      <section className="zx-panel app-builder-editor-section">
        <div className="app-builder-detail-grid">
          {displayFields.map((field) => (
            <div key={field.key} className="app-builder-detail-item">
              <span className="app-builder-detail-item__label">{field.label}</span>
              <span className="app-builder-detail-item__value">
                {record ? formatDynamicValue(record.values[field.key]) : '—'}
              </span>
            </div>
          ))}
        </div>
        {record ? (
          <Typography.Text type="tertiary" size="small">
            创建于 <DateTimeText value={record.createdAt} />
            ，更新于 <DateTimeText value={record.updatedAt} />
          </Typography.Text>
        ) : (
          <Typography.Text type="tertiary" size="small">
            详情字段布局来自页面配置；预览模式不会读取或写入业务记录。
          </Typography.Text>
        )}
      </section>
      {(page.relatedLists ?? []).map((related) => (
        <RuntimeRelatedList
          key={related.key}
          appId={appId}
          runtime={runtime}
          parentPage={page}
          relatedList={related}
          parentRecordId={recordId}
          parentRecord={record}
          parentModel={model}
          preview={preview}
          onOpenPage={onOpenPage}
        />
      ))}
      {formState && (
        <RuntimeForm
          key={`${formState.key}-${record?.id ?? 'preview'}-${record?.revision ?? 0}`}
          appId={appId}
          runtime={runtime}
          pageKey={page.key}
          form={formState}
          model={model}
          record={record}
          preview={preview}
          mode="modal"
          onCancel={() => setFormState(null)}
          onSubmitted={() => setFormState(null)}
        />
      )}
    </div>
  );
}
