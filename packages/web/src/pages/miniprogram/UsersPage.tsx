import { miniprogramUserSortFields } from '@zenith/shared/miniprogram';
import { useServerTableSort } from '@/utils/table-columns';
import { SensitiveText } from '@/components/sensitive';
import { useState } from 'react';
import { AppModal } from '@/components/AppModal';
import { ModalFooter } from '@/components/ModalFooter';
import { EditFormModal } from '@/components/EditFormModal';
import { Form, InputNumber, Tag, Toast } from '@douyinfe/semi-ui';
import {
  MINIPROGRAM_USER_STATUS_LABELS,
  MINIPROGRAM_USER_STATUS_OPTIONS,
  type MiniprogramUser,
  type MiniprogramUserStatus,
  type UpdateMiniprogramUserInput,
  miniprogramUserContract,
} from '@zenith/shared/miniprogram';
import { usePermission } from '@/hooks/usePermission';
import { useEditModal } from '@/hooks/useEditModal';
import { useListPage } from '@/hooks/useListPage';
import { ListSearchToolbar, useCrudOperationColumn } from '@/components/list-page';
import ConfigurableTable from '@/components/ConfigurableTable';
import { EMPTY_PLACEHOLDER, createdAtColumn, dateTimeColumn, renderEllipsis } from '@/utils/table-columns';
import {
  useBindMiniprogramUserMember,
  useMiniprogramUserDetail,
  useMiniprogramUserList,
  useSaveMiniprogramUser,
} from '@/hooks/queries/miniprogram-users';
import { useMiniprogramAccounts } from './useMiniprogramAccounts';
import { MiniprogramAccountRequiredBanner } from './MiniprogramAccountRequiredBanner';
import { MiniprogramAccountSwitcher } from './MiniprogramAccountSwitcher';

const USER_STATUS_TAG_COLOR: Record<MiniprogramUserStatus, 'green' | 'red'> = {
  active: 'green',
  blacklisted: 'red',
};

export default function UsersPage() {
  const { hasPermission: can } = usePermission();
  const { accounts, currentId, setCurrentId, loading: accountsLoading } = useMiniprogramAccounts();
  const { sort, sortColumn, changeSort } = useServerTableSort(miniprogramUserSortFields, { urlKey: 'list' });
  const page = useListPage({
    extraQuery: sort,
    urlKey: 'list',
    contract: miniprogramUserContract,
    resetKey: currentId,
    useList: useMiniprogramUserList,
    params: { accountId: currentId ?? 0 },
    enabled: !!currentId,
  });
  const { tableProps } = page;

  const modal = useEditModal<MiniprogramUser, UpdateMiniprogramUserInput>({
    entityName: '小程序用户',
    save: useSaveMiniprogramUser(),
    useDetail: useMiniprogramUserDetail,
    toValues: (record) => ({ status: record.status, remark: record.remark ?? '' }),
    labelWidth: 72,
  });

  const [bindTarget, setBindTarget] = useState<MiniprogramUser | null>(null);
  const [bindMemberId, setBindMemberId] = useState<number | null>(null);
  const bindMutation = useBindMiniprogramUserMember();

  const openBind = (record: MiniprogramUser) => {
    setBindTarget(record);
    setBindMemberId(record.memberId ?? null);
  };

  const handleBind = async () => {
    if (!bindTarget || !bindMemberId) {
      Toast.warning('请输入会员 ID');
      return;
    }
    await bindMutation.mutateAsync({ params: { id: bindTarget.id }, body: { memberId: bindMemberId } });
    Toast.success('绑定成功');
    setBindTarget(null);
  };

  const operationColumn = useCrudOperationColumn<MiniprogramUser>({
    permissions: { edit: 'miniprogram:user:update' },
    edit: modal,
    label: (record) => record.nickname || record.openid,
    extra: (record) => [
      {
        key: 'bind',
        label: '绑定会员',
        hidden: !can('miniprogram:user:bind'),
        onClick: () => openBind(record),
      },
    ],
    width: 190,
    desktopInlineKeys: ['edit', 'bind'],
    menuAriaLabel: '小程序用户操作',
  });

  const columns = [
    {
      title: '用户',
      dataIndex: 'nickname',
      ...sortColumn('nickname'),
      minWidth: 160,
      render: (v: string | null) => v || '（未命名）',
    },
    { title: 'openid', dataIndex: 'openid', width: 220, render: renderEllipsis },
    {
      title: '手机号',
      dataIndex: 'phone',
      width: 130,
      render: (v: string | null, record: MiniprogramUser) => (
        <SensitiveText entity="MiniprogramUser" id={record.id} field="phone" value={v} />
      ),
    },
    {
      title: '会员 ID',
      dataIndex: 'memberId',
      width: 90,
      align: 'center' as const,
      render: (v: number | null) => (v ? String(v) : EMPTY_PLACEHOLDER),
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 90,
      render: (v: MiniprogramUserStatus) => (
        <Tag color={USER_STATUS_TAG_COLOR[v]} type="light">
          {MINIPROGRAM_USER_STATUS_LABELS[v]}
        </Tag>
      ),
    },
    dateTimeColumn('最近登录', 'lastLoginAt'),
    createdAtColumn,
    operationColumn,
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
        filterTitle="小程序用户筛选"
      />

      <MiniprogramAccountRequiredBanner loading={accountsLoading} accountCount={accounts.length} />

      <ConfigurableTable columns={columns} onChange={(change) => changeSort(change, page.resetPage)} {...tableProps} />

      <EditFormModal modal={modal} width={520}>
        <Form.Select
          field="status"
          label="状态"
          style={{ width: '100%' }}
          optionList={MINIPROGRAM_USER_STATUS_OPTIONS}
          placeholder="请选择状态"
          rules={[{ required: true, message: '请选择状态' }]}
        />
        <Form.TextArea field="remark" label="备注" rows={3} placeholder="请输入备注" />
      </EditFormModal>

      <AppModal
        title={bindTarget ? `绑定会员：${bindTarget.nickname || bindTarget.openid}` : '绑定会员'}
        visible={!!bindTarget}
        onCancel={() => setBindTarget(null)}
        width={420}
        footer={
          <ModalFooter
            onCancel={() => setBindTarget(null)}
            onOk={() => void handleBind()}
            loading={bindMutation.isPending}
            okText="绑定"
          />
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span style={{ color: 'var(--semi-color-text-2)' }}>输入要绑定的会员 ID（需为当前租户下已存在的会员）</span>
          <InputNumber
            style={{ width: '100%' }}
            min={1}
            precision={0}
            value={bindMemberId ?? undefined}
            onChange={(value) => setBindMemberId(typeof value === 'number' ? value : null)}
            placeholder="会员 ID"
          />
        </div>
      </AppModal>
    </div>
  );
}
