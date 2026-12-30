import { FormStatusRadioGroup } from '@/components/FormStatusRadioGroup';
import { miniprogramNotifyBindingSortFields } from '@zenith/shared/miniprogram';
import { overflowTagColumn, useServerTableSort } from '@/utils/table-columns';
import { Form, Tag, Toast } from '@douyinfe/semi-ui';
import {
  MINIPROGRAM_SUBSCRIBE_STATE_LABELS,
  MINIPROGRAM_SUBSCRIBE_STATE_OPTIONS,
  miniprogramNotifyBindingContract,
  miniprogramNotifyEventOptions,
  type CreateMiniprogramNotifyBindingInput,
  type MiniprogramNotifyBinding,
  type MiniprogramNotifyBindingListItem,
  type MiniprogramSubscribeState,
} from '@zenith/shared/miniprogram';
import { usePermission } from '@/hooks/usePermission';
import { useEditModal } from '@/hooks/useEditModal';
import { useListPage } from '@/hooks/useListPage';
import { EditFormModal } from '@/components/EditFormModal';
import { ListSearchToolbar, useCrudOperationColumn, useStatusToggle } from '@/components/list-page';
import { CreateButton } from '@/components/toolbar-controls';
import ConfigurableTable from '@/components/ConfigurableTable';
import { createdAtColumn, EMPTY_PLACEHOLDER, renderCodeEllipsis } from '@/utils/table-columns';
import { abortSubmit } from '@/lib/abort-submit';
import {
  useDeleteMiniprogramNotifyBindings,
  useMiniprogramNotifyBindingDetail,
  useMiniprogramNotifyBindingList,
  useSaveMiniprogramNotifyBinding,
} from '@/hooks/queries/miniprogram-notify-bindings';
import { useMiniprogramAccounts } from './useMiniprogramAccounts';
import { MiniprogramAccountRequiredBanner } from './MiniprogramAccountRequiredBanner';
import { MiniprogramAccountSwitcher } from './MiniprogramAccountSwitcher';

type NotifyBindingFormValues = {
  eventKey: string;
  templateId: string;
  page?: string;
  miniprogramState: MiniprogramSubscribeState;
  dataMappingText: string;
  status: 'enabled' | 'disabled';
  remark?: string;
};

function parseMappingText(text: string): Record<string, string> {
  const mapping: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const idx = line.search(/[=:：]/);
    const key = idx > 0 ? line.slice(0, idx).trim() : '';
    const value = idx > 0 ? line.slice(idx + 1).trim() : '';
    if (!key || !value) {
      Toast.warning(`字段映射格式应为 key=值模板：${line}`);
      abortSubmit('validation');
    }
    mapping[key] = value;
  }
  return mapping;
}

function formatMappingText(mapping: Record<string, string>): string {
  return Object.entries(mapping)
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
}

const STATE_OPTIONS = MINIPROGRAM_SUBSCRIBE_STATE_OPTIONS;

export default function NotifyBindingsPage() {
  const { hasPermission: can } = usePermission();
  const { accounts, currentId, setCurrentId, loading: accountsLoading } = useMiniprogramAccounts();
  const { sort, sortColumn, changeSort } = useServerTableSort(miniprogramNotifyBindingSortFields, { urlKey: 'list' });
  const page = useListPage({
    extraQuery: sort,
    urlKey: 'list',
    contract: miniprogramNotifyBindingContract,
    resetKey: currentId,
    useList: useMiniprogramNotifyBindingList,
    params: { accountId: currentId ?? 0 },
    enabled: !!currentId,
  });
  const { tableProps } = page;

  const saveMutation = useSaveMiniprogramNotifyBinding();
  const modal = useEditModal<
    MiniprogramNotifyBinding,
    NotifyBindingFormValues,
    Partial<CreateMiniprogramNotifyBindingInput>
  >({
    entityName: '订阅消息绑定',
    save: saveMutation,
    useDetail: useMiniprogramNotifyBindingDetail,
    defaults: {
      eventKey: '',
      templateId: '',
      page: '',
      miniprogramState: 'formal',
      dataMappingText: '',
      status: 'enabled',
      remark: '',
    },
    toValues: (record) => ({
      eventKey: record.eventKey,
      templateId: record.templateId,
      page: record.page ?? '',
      miniprogramState: record.miniprogramState,
      dataMappingText: formatMappingText(record.dataMapping),
      status: record.status,
      remark: record.remark ?? '',
    }),
    beforeSave: (values) => ({
      accountId: currentId ?? 0,
      eventKey: values.eventKey.trim(),
      templateId: values.templateId.trim(),
      page: values.page?.trim() || undefined,
      miniprogramState: values.miniprogramState,
      dataMapping: parseMappingText(values.dataMappingText ?? ''),
      status: values.status,
      remark: values.remark?.trim() || undefined,
    }),
    labelWidth: 130,
  });

  const deleteMutation = useDeleteMiniprogramNotifyBindings();
  const toggleStatusMutation = useSaveMiniprogramNotifyBinding();
  const status = useStatusToggle<MiniprogramNotifyBinding>({
    toggle: (record, enabled) =>
      toggleStatusMutation.mutateAsync({ id: record.id, values: { status: enabled ? 'enabled' : 'disabled' } }),
    confirmDisable: (record) => ({
      title: '确认停用',
      content: `停用后事件「${record.eventKey}」将不再通过订阅消息触达，确认停用？`,
      danger: true,
    }),
    disabled: !can('miniprogram:notify-binding:update'),
  });

  const operationColumn = useCrudOperationColumn<MiniprogramNotifyBinding>({
    permission: 'miniprogram:notify-binding',
    edit: modal,
    remove: deleteMutation,
    title: (record) => `确定要删除事件「${record.eventKey}」的订阅消息绑定？`,
    content: '删除后该事件的通知不再自动发送小程序订阅消息。',
    width: 150,
  });

  const columns = [
    { title: '通知事件', dataIndex: 'eventKey', minWidth: 220, render: renderCodeEllipsis, ...sortColumn('eventKey') },
    { title: '订阅模板 ID', dataIndex: 'templateId', width: 220, render: renderCodeEllipsis },
    {
      title: '模板状态',
      dataIndex: 'templateStatus',
      width: 100,
      render: (value: MiniprogramNotifyBindingListItem['templateStatus']) => {
        if (value === 'enabled')
          return (
            <Tag color="green" type="light">
              可用
            </Tag>
          );
        return (
          <Tag color="orange" type="light">
            {value === 'disabled' ? '已停用' : '已缺失'}
          </Tag>
        );
      },
    },
    {
      title: '跳转页面',
      dataIndex: 'page',
      width: 200,
      render: (value: string | null) => value || EMPTY_PLACEHOLDER,
    },
    {
      title: '跳转版本',
      dataIndex: 'miniprogramState',
      width: 100,
      render: (value: MiniprogramSubscribeState) => (
        <Tag color={value === 'formal' ? 'green' : 'orange'} type="light">
          {MINIPROGRAM_SUBSCRIBE_STATE_LABELS[value]}
        </Tag>
      ),
    },
    overflowTagColumn<MiniprogramNotifyBinding>({
      title: '字段映射',
      dataIndex: 'dataMapping',
      width: 220,
      contentWidth: '100%',
      getItems: (_value, record) => Object.keys(record.dataMapping).map((key) => ({ key, label: key })),
    }),
    createdAtColumn,
    status.column(),
    operationColumn,
  ];

  return (
    <div className="page-container">
      <ListSearchToolbar
        page={page}
        filters={['keyword', 'status']}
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
            permission="miniprogram:notify-binding:create"
            disabled={!currentId}
            onClick={modal.openCreate}
          />
        }
        filterTitle="订阅消息绑定筛选"
      />

      <MiniprogramAccountRequiredBanner loading={accountsLoading} accountCount={accounts.length} />

      <ConfigurableTable columns={columns} onChange={(change) => changeSort(change, page.resetPage)} {...tableProps} />

      <EditFormModal modal={modal} width={640}>
        <Form.Select
          field="eventKey"
          label="通知事件"
          optionList={miniprogramNotifyEventOptions}
          filter
          style={{ width: '100%' }}
          placeholder="请选择支持小程序订阅的事件"
          rules={[{ required: true, message: '请选择通知事件' }]}
        />
        <Form.Input
          field="templateId"
          label="订阅模板 ID"
          placeholder="微信订阅消息模板 ID"
          rules={[{ required: true, message: '请输入订阅模板 ID' }]}
        />
        <Form.Input field="page" label="跳转页面" placeholder="例如 pages/campaign/index" />
        <Form.Select
          field="miniprogramState"
          label="跳转版本"
          style={{ width: '100%' }}
          optionList={STATE_OPTIONS}
          placeholder="请选择跳转版本"
        />
        <Form.TextArea
          field="dataMappingText"
          label="字段映射"
          rows={5}
          placeholder={'每行一个：模板字段=值模板\nthing1={{campaignName}}\nphrase2={{prizeName}}\ntime3={{now}}'}
        />
        <FormStatusRadioGroup />
        <Form.TextArea field="remark" label="备注" rows={2} placeholder="请输入备注" />
      </EditFormModal>
    </div>
  );
}
