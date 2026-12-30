import { miniprogramKfSessionSortFields } from '@zenith/shared/miniprogram';
import { useServerTableSort } from '@/utils/table-columns';
import { useState } from 'react';
import AppSideSheet from '@/components/AppSideSheet';
import { Button, Empty, Modal, Tag, TextArea, Toast } from '@douyinfe/semi-ui';
import {
  MINIPROGRAM_KF_SESSION_STATUS_LABELS,
  MINIPROGRAM_MESSAGE_DIRECTION_LABELS,
  MINIPROGRAM_MESSAGE_TYPE_LABELS,
  miniprogramKfSessionContract,
  type MiniprogramKfSession,
  type MiniprogramKfSessionStatus,
  type MiniprogramMessage,
} from '@zenith/shared/miniprogram';
import { usePermission } from '@/hooks/usePermission';
import { useListPage } from '@/hooks/useListPage';
import { useRecoverableCommand } from '@/hooks/queries/commands';
import DateTimeText from '@/components/DateTimeText';
import { ListSearchToolbar } from '@/components/list-page';
import { createOperationColumn } from '@/components/ResponsiveTableActions';
import ConfigurableTable from '@/components/ConfigurableTable';
import { EMPTY_PLACEHOLDER, createdAtColumn, dateTimeColumn, renderEllipsis } from '@/utils/table-columns';
import {
  useCloseMiniprogramKfSession,
  useMiniprogramKfMessages,
  useMiniprogramKfSessionList,
  useReplyMiniprogramKfSession,
} from '@/hooks/queries/miniprogram-kf';
import { useMiniprogramAccounts } from './useMiniprogramAccounts';
import { MiniprogramAccountRequiredBanner } from './MiniprogramAccountRequiredBanner';
import { MiniprogramAccountSwitcher } from './MiniprogramAccountSwitcher';

const SESSION_STATUS_TAG_COLOR: Record<MiniprogramKfSessionStatus, 'green' | 'grey'> = {
  open: 'green',
  closed: 'grey',
};

export default function KfSessionsPage() {
  const { hasPermission: can } = usePermission();
  const { accounts, currentId, setCurrentId, loading: accountsLoading } = useMiniprogramAccounts();
  const { sort, sortColumn, changeSort } = useServerTableSort(miniprogramKfSessionSortFields, { urlKey: 'list' });
  const page = useListPage({
    extraQuery: sort,
    urlKey: 'list',
    contract: miniprogramKfSessionContract,
    resetKey: currentId,
    useList: useMiniprogramKfSessionList,
    params: { accountId: currentId ?? 0 },
    enabled: !!currentId,
  });
  const { tableProps } = page;

  const [activeSession, setActiveSession] = useState<MiniprogramKfSession | null>(null);
  const [replyText, setReplyText] = useState('');
  const messagesQuery = useMiniprogramKfMessages(activeSession?.id, !!activeSession);
  useRecoverableCommand(miniprogramKfSessionContract.reply);
  const replyMutation = useReplyMiniprogramKfSession();
  const closeMutation = useCloseMiniprogramKfSession();

  const messages = messagesQuery.data?.list ?? [];

  const handleReply = async () => {
    if (!activeSession) return;
    const content = replyText.trim();
    if (!content) {
      Toast.warning('请输入回复内容');
      return;
    }
    await replyMutation.mutateAsync({ params: { id: activeSession.id }, body: { content } });
    Toast.success('回复成功');
    setReplyText('');
  };

  const handleClose = (record: MiniprogramKfSession) => {
    Modal.confirm({
      title: `关闭「${record.openid}」的客服会话？`,
      content: '关闭后用户再次发送消息会自动重新打开会话。',
      onOk: async () => {
        await closeMutation.mutateAsync({ params: { id: record.id } });
        if (activeSession?.id === record.id) setActiveSession(null);
        Toast.success('会话已关闭');
      },
    });
  };

  const columns = [
    { title: '用户 openid', dataIndex: 'openid', minWidth: 220, render: renderEllipsis },
    {
      title: '状态',
      dataIndex: 'status',
      width: 100,
      render: (v: MiniprogramKfSessionStatus) => (
        <Tag color={SESSION_STATUS_TAG_COLOR[v]} type="light">
          {MINIPROGRAM_KF_SESSION_STATUS_LABELS[v]}
        </Tag>
      ),
    },
    {
      title: '未读消息',
      dataIndex: 'unreadCount',
      width: 100,
      align: 'center' as const,
    },
    { ...dateTimeColumn('最近消息', 'lastMessageAt'), ...sortColumn('lastMessageAt') },
    createdAtColumn,
    createOperationColumn<MiniprogramKfSession>({
      width: 210,
      desktopInlineKeys: ['view', 'close'],
      menuAriaLabel: '客服会话操作',
      actions: (record) => [
        {
          key: 'view',
          label: '查看消息',
          onClick: () => {
            setActiveSession(record);
            setReplyText('');
          },
        },
        {
          key: 'close',
          label: '关闭会话',
          hidden: record.status === 'closed' || !can('miniprogram:kf:close'),
          onClick: () => handleClose(record),
        },
      ],
    }),
  ];

  const renderMessage = (message: MiniprogramMessage) => {
    const mine = message.direction === 'out';
    return (
      <div
        key={message.id}
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: mine ? 'flex-end' : 'flex-start',
          gap: 4,
        }}
      >
        <div style={{ fontSize: 12, color: 'var(--semi-color-text-2)' }}>
          {mine
            ? MINIPROGRAM_MESSAGE_DIRECTION_LABELS[message.direction]
            : `${message.openid} · ${MINIPROGRAM_MESSAGE_DIRECTION_LABELS[message.direction]}`}
          {' · '}
          {MINIPROGRAM_MESSAGE_TYPE_LABELS[message.msgType]}
          {' · '}
          <DateTimeText value={message.createdAt} />
        </div>
        <div
          style={{
            maxWidth: '78%',
            padding: '8px 12px',
            borderRadius: 'var(--semi-border-radius-medium)',
            background: mine ? 'var(--semi-color-primary-light-default)' : 'var(--semi-color-fill-0)',
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
          }}
        >
          {message.content || EMPTY_PLACEHOLDER}
        </div>
        {message.status === 'failed' && (
          <span style={{ fontSize: 12, color: 'var(--semi-color-danger)' }}>发送失败：{message.errMsg}</span>
        )}
      </div>
    );
  };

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
        filterTitle="客服会话筛选"
      />

      <MiniprogramAccountRequiredBanner loading={accountsLoading} accountCount={accounts.length} />

      <ConfigurableTable columns={columns} onChange={(change) => changeSort(change, page.resetPage)} {...tableProps} />

      <AppSideSheet
        title={activeSession ? `客服会话 · ${activeSession.openid}` : '客服会话'}
        visible={!!activeSession}
        onCancel={() => setActiveSession(null)}
        width={720}
        closeOnEsc
        bodyStyle={{ display: 'flex', flexDirection: 'column', paddingBottom: 24 }}
      >
        {activeSession && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, flex: 1, minHeight: 0 }}>
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 12,
                flex: 1,
                minHeight: 0,
                overflow: 'auto',
                padding: '4px 4px 8px',
              }}
            >
              {messagesQuery.isFetching && messages.length === 0 ? (
                <div style={{ padding: 24, textAlign: 'center', color: 'var(--semi-color-text-2)' }}>加载中…</div>
              ) : messages.length === 0 ? (
                <Empty description="暂无消息记录" />
              ) : (
                messages.map(renderMessage)
              )}
            </div>
            {activeSession.status === 'closed' ? (
              <div style={{ color: 'var(--semi-color-text-2)' }}>会话已关闭；用户再次发送消息后会自动重新打开。</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <TextArea
                  value={replyText}
                  onChange={(value) => setReplyText(value)}
                  rows={3}
                  maxCount={2000}
                  placeholder="输入回复内容，通过微信客服消息通道发送给用户"
                />
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <Button
                    theme="solid"
                    type="primary"
                    loading={replyMutation.isPending}
                    onClick={() => void handleReply()}
                  >
                    发送回复
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </AppSideSheet>
    </div>
  );
}
