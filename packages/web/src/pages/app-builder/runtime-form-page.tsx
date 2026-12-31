import { Empty, Tag, Typography } from '@douyinfe/semi-ui';
import type {
  AppBuilderForm,
  AppBuilderFormContext,
  AppBuilderModel,
  AppBuilderPage,
  AppBuilderRuntime,
} from '@zenith/shared/app-builder';
import PageLoading from '@/components/PageLoading';
import { useAppBuilderRecord } from '@/hooks/queries/app-builder';
import { RuntimeForm, type RuntimeFormContextField } from './runtime-form';

export interface RuntimeFormPageProps {
  readonly appId: number;
  readonly runtime: AppBuilderRuntime;
  readonly page: AppBuilderPage;
  readonly preview: boolean;
  readonly recordId: number | undefined;
  readonly contextFields?: readonly RuntimeFormContextField[];
  readonly submitContext?: AppBuilderFormContext;
}

function RuntimeFormPageWithRecord({
  appId,
  runtime,
  page,
  form,
  model,
  recordId,
}: Readonly<{
  appId: number;
  runtime: AppBuilderRuntime;
  page: AppBuilderPage;
  form: AppBuilderForm;
  model: AppBuilderModel;
  recordId: number;
}>) {
  const query = useAppBuilderRecord(appId, model.key, recordId);
  if (query.isLoading) return <PageLoading inline />;
  if (query.isError || !query.data) return <Empty description="记录不存在或当前账号无权访问" />;
  return (
    <RuntimeForm
      key={`${form.key}-${query.data.id}-${query.data.revision}`}
      appId={appId}
      runtime={runtime}
      pageKey={page.key}
      form={form}
      model={model}
      record={query.data}
      mode="inline"
    />
  );
}

export default function RuntimeFormPage({
  appId,
  runtime,
  page,
  preview,
  recordId,
  contextFields,
  submitContext,
}: Readonly<RuntimeFormPageProps>) {
  const form = runtime.forms.find((item) => item.key === page.formKey);
  const model = runtime.models.find((item) => item.key === page.model);
  if (!form || !model) return <Empty description="表单页面缺少可访问的表单或模型" />;
  if (form.operation !== 'create' && !preview) {
    if (!recordId) {
      return <Empty description="编辑或业务动作表单需要从列表、详情进入，或在链接中附带 recordId 参数" />;
    }
    return (
      <RuntimeFormPageWithRecord
        appId={appId}
        runtime={runtime}
        page={page}
        form={form}
        model={model}
        recordId={recordId}
      />
    );
  }
  return (
    <div className="app-builder-model-section">
      <div className="app-builder-inline-actions">
        <Tag color="blue">{form.label || form.key}</Tag>
        <Typography.Text type="tertiary" size="small">
          {model.label || model.key} · 页面「{page.label || page.key}」
        </Typography.Text>
      </div>
      <section className="zx-panel app-builder-editor-section">
        <RuntimeForm
          appId={appId}
          runtime={runtime}
          pageKey={page.key}
          form={form}
          model={model}
          preview={preview}
          mode="inline"
          contextFields={contextFields}
          submitContext={submitContext}
        />
      </section>
    </div>
  );
}
