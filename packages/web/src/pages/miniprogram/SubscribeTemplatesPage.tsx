import { FormStatusRadioGroup } from '@/components/FormStatusRadioGroup';
import { miniprogramSubscribeTemplateSortFields } from '@zenith/shared/miniprogram';
import { overflowTagColumn, useServerTableSort } from '@/utils/table-columns';
import { Button, Form, Tag, Toast } from '@douyinfe/semi-ui';
import {
  MINIPROGRAM_SUBSCRIBE_TEMPLATE_TYPE_LABELS,
  MINIPROGRAM_SUBSCRIBE_TEMPLATE_TYPE_OPTIONS,
  miniprogramSubscribeTemplateContract,
  type CreateMiniprogramSubscribeTemplateInput,
  type MiniprogramSubscribeTemplate,
  type MiniprogramSubscribeTemplateType,
} from '@zenith/shared/miniprogram';
import { usePermission } from '@/hooks/usePermission';
import { useEditModal } from '@/hooks/useEditModal';
import { useListPage } from '@/hooks/useListPage';
import { EditFormModal } from '@/components/EditFormModal';
import { ListSearchToolbar, useCrudOperationColumn, useStatusToggle } from '@/components/list-page';
import { CreateButton } from '@/components/toolbar-controls';
import ConfigurableTable from '@/components/ConfigurableTable';
import { createdAtColumn, renderEllipsis } from '@/utils/table-columns';
import { abortSubmit } from '@/lib/abort-submit';
import {
  useDeleteMiniprogramSubscribeTemplates,
  useMiniprogramSubscribeTemplateDetail,
  useMiniprogramSubscribeTemplateList,
  useSaveMiniprogramSubscribeTemplate,
  useSyncMiniprogramSubscribeTemplates,
} from '@/hooks/queries/miniprogram-subscribe';
import { useMiniprogramAccounts } from './useMiniprogramAccounts';
import { MiniprogramAccountRequiredBanner } from './MiniprogramAccountRequiredBanner';
import { MiniprogramAccountSwitcher } from './MiniprogramAccountSwitcher';

type TemplateFormValues = {
  templateId: string;
  title: string;
  type: MiniprogramSubscribeTemplateType;
  fieldsText: string;
  status: 'enabled' | 'disabled';
  remark?: string;
};

function parseFieldsText(text: string): { key: string; label: string }[] {
  const fields: { key: string; label: string }[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const idx = line.search(/[=:：]/);
    const key = idx > 0 ? line.slice(0, idx).trim() : '';
    const label = idx > 0 ? line.slice(idx + 1).trim() : '';
    if (!key || !label) {
      Toast.warning(`字段映射格式应为 key=展示名：${line}`);
      abortSubmit('validation');
    }
    fields.push({ key, label });
  }
  return fields;
}

export default function SubscribeTemplatesPage() {
  const { hasPermission: can } = usePermission();
  const { accounts, currentId, setCurrentId, loading: accountsLoading } = useMiniprogramAccounts();
  const { sort, sortColumn, changeSort } = useServerTableSort(miniprogramSubscribeTemplateSortFields, {
    urlKey: 'list',
  });
  const page = useListPage({
    extraQuery: sort,
    urlKey: 'list',
    contract: miniprogramSubscribeTemplateContract,
    resetKey: currentId,
    useList: useMiniprogramSubscribeTemplateList,
    params: { accountId: currentId ?? 0 },
    enabled: !!currentId,
  });
  const { tableProps } = page;

  const saveMutation = useSaveMiniprogramSubscribeTemplate();
  const modal = useEditModal<
    MiniprogramSubscribeTemplate,
    TemplateFormValues,
    Partial<CreateMiniprogramSubscribeTemplateInput>
  >({
    entityName: '订阅消息模板',
    save: saveMutation,
    useDetail: useMiniprogramSubscribeTemplateDetail,
    defaults: { type: 'once', fieldsText: '', status: 'enabled', templateId: '', title: '' },
    toValues: (record) => ({
      templateId: record.templateId,
      title: record.title,
      type: record.type,
      fieldsText: record.fields.map((f) => `${f.key}=${f.label}`).join('\n'),
      status: record.status,
      remark: record.remark ?? undefined,
    }),
    beforeSave: (values, { isEdit }) => {
      const fields = parseFieldsText(values.fieldsText ?? '');
      return {
        accountId: currentId ?? 0,
        templateId: values.templateId,
        title: values.title,
        type: values.type,
        fields,
        status: values.status,
        remark: values.remark,
        ...(isEdit ? { templateId: values.templateId } : {}),
      };
    },
    labelWidth: 100,
  });

  const syncMutation = useSyncMiniprogramSubscribeTemplates();
  const deleteMutation = useDeleteMiniprogramSubscribeTemplates();
  const toggleStatusMutation = useSaveMiniprogramSubscribeTemplate();

  const status = useStatusToggle<MiniprogramSubscribeTemplate>({
    toggle: (record, enabled) =>
      toggleStatusMutation.mutateAsync({ id: record.id, values: { status: enabled ? 'enabled' : 'disabled' } }),
    confirmDisable: (record) => ({
      title: '确认停用',
      content: `停用后模板「${record.title}」将无法用于发送订阅消息，确认停用？`,
      danger: true,
    }),
    disabled: !can('miniprogram:subscribe-template:update'),
  });

  const handleSync = async () => {
    if (!currentId) return;
    const data = await syncMutation.mutateAsync({ body: { accountId: currentId } });
    Toast.success(`同步完成：新增 ${data.created} 个，更新 ${data.updated} 个，共 ${data.total} 个`);
  };

  const operationColumn = useCrudOperationColumn<MiniprogramSubscribeTemplate>({
    permission: 'miniprogram:subscribe-template',
    edit: modal,
    remove: deleteMutation,
    title: (record) => `确定要删除订阅消息模板「${record.title}」？`,
    content: '删除后发送消息时需重新同步或录入该模板。',
    width: 150,
  });

  const columns = [
    { title: '模板标题', dataIndex: 'title', minWidth: 180, render: renderEllipsis, ...sortColumn('title') },
    { title: '模板 ID', dataIndex: 'templateId', width: 230, render: renderEllipsis },
    {
      title: '类型',
      dataIndex: 'type',
      width: 110,
      render: (v: MiniprogramSubscribeTemplateType) => (
        <Tag color={v === 'longterm' ? 'purple' : 'blue'} type="light">
          {MINIPROGRAM_SUBSCRIBE_TEMPLATE_TYPE_LABELS[v]}
        </Tag>
      ),
    },
    overflowTagColumn<MiniprogramSubscribeTemplate>({
      title: '字段映射',
      dataIndex: 'fields',
      width: 240,
      contentWidth: '100%',
      getItems: (_value, record) => record.fields.map(({ key, label }) => ({ key, label })),
    }),
    createdAtColumn,
    status.column(),
    operationColumn,
  ];

  return (
    <div className="page-container">
      <ListSearchToolbar
        page={page}
        filters={['keyword', 'type', 'status']}
        extraFilters={
          <MiniprogramAccountSwitcher
            accounts={accounts}
            value={currentId}
            onChange={setCurrentId}
            loading={accountsLoading}
          />
        }
        create={
          <CreateButton
            permission="miniprogram:subscribe-template:create"
            disabled={!currentId}
            onClick={modal.openCreate}
          />
        }
        actions={
          can('miniprogram:subscribe-template:sync') ? (
            <Button loading={syncMutation.isPending} disabled={!currentId} onClick={() => void handleSync()}>
              同步模板
            </Button>
          ) : null
        }
        filterTitle="订阅消息模板筛选"
      />

      <MiniprogramAccountRequiredBanner loading={accountsLoading} accountCount={accounts.length} />

      <ConfigurableTable columns={columns} onChange={(change) => changeSort(change, page.resetPage)} {...tableProps} />

      <EditFormModal modal={modal} width={620}>
        <Form.Input
          field="templateId"
          label="模板 ID"
          placeholder="微信订阅消息模板 ID（同步模板后自动生成）"
          disabled={modal.isEdit}
          rules={[{ required: true, message: '请输入模板 ID' }]}
        />
        <Form.Input
          field="title"
          label="模板标题"
          placeholder="请输入模板标题"
          rules={[{ required: true, message: '请输入模板标题' }]}
        />
        <Form.Select
          field="type"
          label="模板类型"
          style={{ width: '100%' }}
          optionList={MINIPROGRAM_SUBSCRIBE_TEMPLATE_TYPE_OPTIONS}
          placeholder="请选择模板类型"
        />
        <FormStatusRadioGroup />
        <Form.TextArea
          field="fieldsText"
          label="字段映射"
          rows={4}
          placeholder={'每行一个：key=展示名\ncharacter_string1=订单编号\nphrase2=订单状态'}
        />
        <Form.TextArea field="remark" label="备注" rows={2} placeholder="请输入备注" />
      </EditFormModal>
    </div>
  );
}
