import { miniprogramSubscribeSendSortFields } from '@zenith/shared/miniprogram';
import { useServerTableSort } from '@/utils/table-columns';
import { Button, Form, Tag, Toast } from '@douyinfe/semi-ui';
import {
  MINIPROGRAM_SUBSCRIBE_SEND_STATUS_LABELS,
  type MiniprogramSubscribeSend,
  type MiniprogramSubscribeSendStatus,
  type SendMiniprogramSubscribeInput,
  miniprogramSubscribeSendContract,
} from '@zenith/shared/miniprogram';
import { usePermission } from '@/hooks/usePermission';
import { useEditModal } from '@/hooks/useEditModal';
import { useListPage } from '@/hooks/useListPage';
import { EditFormModal } from '@/components/EditFormModal';
import { ListSearchToolbar } from '@/components/list-page';
import ConfigurableTable from '@/components/ConfigurableTable';
import { dateTimeColumn, renderEllipsis } from '@/utils/table-columns';
import { abortSubmit } from '@/lib/abort-submit';
import {
  useMiniprogramSubscribeSendList,
  useMiniprogramSubscribeTemplateList,
  useSaveMiniprogramSubscribeSend,
} from '@/hooks/queries/miniprogram-subscribe';
import { useMiniprogramAccounts } from './useMiniprogramAccounts';
import { MiniprogramAccountRequiredBanner } from './MiniprogramAccountRequiredBanner';
import { MiniprogramAccountSwitcher } from './MiniprogramAccountSwitcher';

const SEND_STATUS_TAG_COLOR: Record<MiniprogramSubscribeSendStatus, 'green' | 'red' | 'orange'> = {
  pending: 'orange',
  success: 'green',
  failed: 'red',
};

type SendFormValues = {
  templateId: string;
  openid: string;
  page?: string;
  dataJson: string;
};

export default function SubscribeSendsPage() {
  const { hasPermission: can } = usePermission();
  const { accounts, currentId, setCurrentId, loading: accountsLoading } = useMiniprogramAccounts();
  const { sort, sortColumn, changeSort } = useServerTableSort(miniprogramSubscribeSendSortFields, { urlKey: 'list' });
  const page = useListPage({
    extraQuery: sort,
    urlKey: 'list',
    contract: miniprogramSubscribeSendContract,
    resetKey: currentId,
    useList: useMiniprogramSubscribeSendList,
    params: { accountId: currentId ?? 0 },
    enabled: !!currentId,
  });
  const { tableProps } = page;

  const templatesQuery = useMiniprogramSubscribeTemplateList(
    { accountId: currentId ?? 0, status: 'enabled', page: 1, pageSize: 100 },
    !!currentId,
  );
  const templateOptions = (templatesQuery.data?.list ?? []).map((t) => ({
    value: t.templateId,
    label: `${t.title}（${t.templateId}）`,
  }));

  const sendModal = useEditModal<MiniprogramSubscribeSend, SendFormValues, SendMiniprogramSubscribeInput>({
    title: '发送订阅消息',
    save: useSaveMiniprogramSubscribeSend(),
    defaults: { templateId: '', openid: '', page: '', dataJson: '{}' },
    beforeSave: (values) => {
      let data: Record<string, unknown>;
      try {
        const parsed: unknown = JSON.parse(values.dataJson || '{}');
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          Toast.warning('消息数据必须是 JSON 对象');
          abortSubmit('validation');
        }
        data = parsed as Record<string, unknown>;
      } catch {
        Toast.warning('消息数据不是合法的 JSON');
        abortSubmit('validation');
      }
      return {
        accountId: currentId ?? 0,
        templateId: values.templateId,
        openid: values.openid.trim(),
        page: values.page || undefined,
        data,
      };
    },
    successMessage: () => '已发送',
    labelWidth: 120,
  });

  const columns = [
    { title: 'openid', dataIndex: 'openid', minWidth: 220, render: renderEllipsis },
    { title: '模板 ID', dataIndex: 'templateId', width: 230, render: renderEllipsis },
    {
      title: '状态',
      dataIndex: 'status',
      width: 110,
      render: (v: MiniprogramSubscribeSendStatus) => (
        <Tag color={SEND_STATUS_TAG_COLOR[v]} type="light">
          {MINIPROGRAM_SUBSCRIBE_SEND_STATUS_LABELS[v]}
        </Tag>
      ),
    },
    {
      title: '错误信息',
      dataIndex: 'errMsg',
      width: 220,
      render: renderEllipsis,
    },
    { ...dateTimeColumn('发送时间', 'createdAt'), ...sortColumn('createdAt') },
  ];

  return (
    <div className="page-container">
      <ListSearchToolbar
        page={page}
        filters={['keyword', 'status', ['startTime', 'endTime']]}
        extraFilters={
          <MiniprogramAccountSwitcher
            accounts={accounts}
            value={currentId}
            onChange={setCurrentId}
            loading={accountsLoading}
          />
        }
        create={
          can('miniprogram:subscribe-send:send') ? (
            <Button
              type="primary"
              disabled={!currentId}
              onClick={() => {
                if (templateOptions.length === 0) {
                  Toast.warning('当前小程序暂无可用模板，请先同步或新增订阅消息模板');
                  return;
                }
                sendModal.openCreate();
              }}
            >
              发送订阅消息
            </Button>
          ) : null
        }
        filterTitle="发送记录筛选"
      />

      <MiniprogramAccountRequiredBanner loading={accountsLoading} accountCount={accounts.length} />

      <ConfigurableTable columns={columns} onChange={(change) => changeSort(change, page.resetPage)} {...tableProps} />

      <EditFormModal modal={sendModal} width={620}>
        <Form.Select
          field="templateId"
          label="消息模板"
          style={{ width: '100%' }}
          optionList={templateOptions}
          placeholder="请选择订阅消息模板"
          rules={[{ required: true, message: '请选择模板' }]}
        />
        <Form.Input
          field="openid"
          label="用户 openid"
          placeholder="接收消息的小程序用户 openid"
          rules={[{ required: true, message: '请输入 openid' }]}
        />
        <Form.Input field="page" label="跳转页面" placeholder="如 pages/order/detail?id=1（选填）" />
        <Form.TextArea
          field="dataJson"
          label="消息数据"
          rows={5}
          placeholder={'{"thing1":"活动名称","time2":"2025-01-01 10:00:00"}'}
        />
      </EditFormModal>
    </div>
  );
}
