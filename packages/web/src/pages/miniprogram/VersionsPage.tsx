import { miniprogramVersionSortFields } from '@zenith/shared/miniprogram';
import { useServerTableSort } from '@/utils/table-columns';
import { useState } from 'react';
import { AppModal } from '@/components/AppModal';
import { ModalFooter } from '@/components/ModalFooter';
import { EditFormModal } from '@/components/EditFormModal';
import { Button, Form, Input, InputNumber, Tag, Toast } from '@douyinfe/semi-ui';
import { confirmDanger } from '@/utils/confirm';
import {
  MINIPROGRAM_AUDIT_STATUS_LABELS,
  MINIPROGRAM_RELEASE_STATUS_LABELS,
  miniprogramVersionContract,
  type CreateMiniprogramVersionInput,
  type MiniprogramAuditStatus,
  type MiniprogramReleaseStatus,
  type MiniprogramVersion,
} from '@zenith/shared/miniprogram';
import { usePermission } from '@/hooks/usePermission';
import { useEditModal } from '@/hooks/useEditModal';
import { useListPage } from '@/hooks/useListPage';
import { useRecoverableCommand } from '@/hooks/queries/commands';
import { ListSearchToolbar, deleteAction } from '@/components/list-page';
import { createOperationColumn } from '@/components/ResponsiveTableActions';
import { CreateButton } from '@/components/toolbar-controls';
import ConfigurableTable from '@/components/ConfigurableTable';
import { createdAtColumn, renderEllipsis } from '@/utils/table-columns';
import {
  useBindMiniprogramTester,
  useCancelMiniprogramVersionAudit,
  useGrayReleaseMiniprogramVersion,
  useMiniprogramTesterList,
  useMiniprogramVersionList,
  useReleaseMiniprogramVersion,
  useRevertGrayMiniprogramVersion,
  useRollbackMiniprogramVersion,
  useSaveMiniprogramVersion,
  useSubmitMiniprogramVersionAudit,
  useSyncMiniprogramVersionAudit,
  useSyncMiniprogramOnlineVersion,
  useUnbindMiniprogramTester,
  useDeleteMiniprogramVersions,
} from '@/hooks/queries/miniprogram-versions';
import { useMiniprogramAccounts } from './useMiniprogramAccounts';
import { MiniprogramAccountRequiredBanner } from './MiniprogramAccountRequiredBanner';
import { MiniprogramAccountSwitcher } from './MiniprogramAccountSwitcher';

const AUDIT_TAG_COLOR: Record<MiniprogramAuditStatus, 'grey' | 'blue' | 'green' | 'red'> = {
  none: 'grey',
  auditing: 'blue',
  pass: 'green',
  reject: 'red',
  cancelled: 'grey',
};

const RELEASE_TAG_COLOR: Record<MiniprogramReleaseStatus, 'grey' | 'green' | 'orange' | 'red'> = {
  unreleased: 'grey',
  released: 'green',
  gray: 'orange',
  rolled_back: 'red',
};

type VersionFormValues = { version: string; description?: string };

export default function VersionsPage() {
  const { hasPermission: can } = usePermission();
  const { accounts, currentId, setCurrentId, loading: accountsLoading } = useMiniprogramAccounts();
  const { sort, sortColumn, changeSort } = useServerTableSort(miniprogramVersionSortFields, { urlKey: 'list' });
  const page = useListPage({
    extraQuery: sort,
    urlKey: 'list',
    contract: miniprogramVersionContract,
    resetKey: currentId,
    useList: useMiniprogramVersionList,
    params: { accountId: currentId ?? 0 },
    enabled: !!currentId,
  });
  const { tableProps } = page;

  const [grayTarget, setGrayTarget] = useState<MiniprogramVersion | null>(null);
  const [grayPercentage, setGrayPercentage] = useState<number>(50);
  const [testerVisible, setTesterVisible] = useState(false);
  const [testerWechatId, setTesterWechatId] = useState('');
  const [testerRemark, setTesterRemark] = useState('');

  const modal = useEditModal<MiniprogramVersion, VersionFormValues, CreateMiniprogramVersionInput>({
    entityName: '小程序版本',
    save: useSaveMiniprogramVersion(),
    defaults: { version: '', description: '' },
    beforeSave: (values) => ({
      accountId: currentId ?? 0,
      version: values.version.trim(),
      description: values.description?.trim() || undefined,
    }),
    successMessage: () => '版本已登记',
    labelWidth: 90,
  });

  useRecoverableCommand(miniprogramVersionContract.submitAudit);
  const deleteMutation = useDeleteMiniprogramVersions();
  const submitMutation = useSubmitMiniprogramVersionAudit();
  const cancelMutation = useCancelMiniprogramVersionAudit();
  const syncMutation = useSyncMiniprogramVersionAudit();
  const releaseMutation = useReleaseMiniprogramVersion();
  const grayMutation = useGrayReleaseMiniprogramVersion();
  const revertGrayMutation = useRevertGrayMiniprogramVersion();
  const rollbackMutation = useRollbackMiniprogramVersion();
  const syncOnlineMutation = useSyncMiniprogramOnlineVersion();

  const testersQuery = useMiniprogramTesterList(
    { accountId: currentId ?? 0, page: 1, pageSize: 100 },
    !!currentId && testerVisible,
  );
  const bindTesterMutation = useBindMiniprogramTester();
  const unbindTesterMutation = useUnbindMiniprogramTester();
  const testers = testersQuery.data?.list ?? [];

  const handleSubmit = async (record: MiniprogramVersion) => {
    await submitMutation.mutateAsync({ params: { id: record.id } });
    Toast.success('已提交审核');
  };
  const handleCancel = async (record: MiniprogramVersion) => {
    await cancelMutation.mutateAsync({ params: { id: record.id } });
    Toast.success('已撤回审核');
  };
  const handleSync = async (record: MiniprogramVersion) => {
    const data = await syncMutation.mutateAsync({ params: { id: record.id } });
    Toast.success(`审核状态：${MINIPROGRAM_AUDIT_STATUS_LABELS[data.auditStatus]}`);
  };
  const handleRelease = (record: MiniprogramVersion) => {
    confirmDanger({
      title: `全量发布版本 ${record.version}？`,
      content: '发布后将向所有小程序用户开放该版本。',
      onOk: async () => {
        const result = await releaseMutation.mutateAsync({ params: { id: record.id } });
        if (result.isOnline) Toast.success('发布成功');
        else Toast.warning('微信已受理发布，请同步核对线上版本');
      },
    });
  };
  const handleGray = async () => {
    if (!grayTarget) return;
    if (!grayPercentage || grayPercentage < 1 || grayPercentage > 100) {
      Toast.warning('请输入 1–100 的灰度比例');
      return;
    }
    await grayMutation.mutateAsync({ params: { id: grayTarget.id }, body: { grayPercentage } });
    Toast.success('已开启灰度发布');
    setGrayTarget(null);
  };
  const handleRevertGray = (record: MiniprogramVersion) => {
    confirmDanger({
      title: `取消版本 ${record.version} 的灰度发布？`,
      onOk: async () => {
        await revertGrayMutation.mutateAsync({ params: { id: record.id } });
        Toast.success('已取消灰度发布');
      },
    });
  };
  const handleRollback = (record: MiniprogramVersion) => {
    confirmDanger({
      title: `回退线上版本（当前 ${record.version}）？`,
      content: '将调用微信版本回退接口，把线上版本回退到上一版本，请确认操作。',
      onOk: async () => {
        await rollbackMutation.mutateAsync({ params: { id: record.id }, body: {} });
        Toast.success('已提交版本回退');
      },
    });
  };
  const handleBindTester = async () => {
    const wechatId = testerWechatId.trim();
    if (!wechatId) {
      Toast.warning('请输入体验者微信号');
      return;
    }
    await bindTesterMutation.mutateAsync({
      body: { accountId: currentId ?? 0, wechatId, remark: testerRemark.trim() || undefined },
    });
    Toast.success('体验成员已绑定');
    setTesterWechatId('');
    setTesterRemark('');
  };
  const handleUnbindTester = async (id: number) => {
    await unbindTesterMutation.mutateAsync({ params: { id } });
    Toast.success('体验成员已解绑');
  };

  const columns = [
    { title: '版本号', dataIndex: 'version', width: 200, render: renderEllipsis },
    { title: '版本描述', dataIndex: 'description', minWidth: 220, render: renderEllipsis },
    {
      title: '审核状态',
      dataIndex: 'auditStatus',
      width: 110,
      render: (v: MiniprogramAuditStatus) => (
        <Tag color={AUDIT_TAG_COLOR[v]} type="light">
          {MINIPROGRAM_AUDIT_STATUS_LABELS[v]}
        </Tag>
      ),
    },
    {
      title: '发布状态',
      dataIndex: 'releaseStatus',
      width: 110,
      render: (v: MiniprogramReleaseStatus, record: MiniprogramVersion) => (
        <Tag color={RELEASE_TAG_COLOR[v]} type="light">
          {record.isOnline ? '当前线上' : MINIPROGRAM_RELEASE_STATUS_LABELS[v]}
        </Tag>
      ),
    },
    {
      title: '审核原因',
      dataIndex: 'auditReason',
      width: 180,
      render: renderEllipsis,
    },
    { ...createdAtColumn, ...sortColumn('createdAt') },
    createOperationColumn<MiniprogramVersion>({
      width: 150,
      desktopInlineKeys: ['submit', 'release'],
      menuAriaLabel: '版本操作',
      actions: (record) => [
        {
          key: 'submit',
          label: '提交审核',
          hidden:
            !can('miniprogram:version:audit') ||
            !['none', 'reject', 'cancelled'].includes(record.auditStatus) ||
            record.releaseStatus === 'released' ||
            record.releaseStatus === 'gray',
          onClick: () => void handleSubmit(record),
        },
        {
          key: 'sync',
          label: '同步审核',
          hidden: !can('miniprogram:version:audit') || record.auditStatus !== 'auditing',
          onClick: () => void handleSync(record),
        },
        {
          key: 'cancel',
          label: '撤回审核',
          hidden: !can('miniprogram:version:audit') || record.auditStatus !== 'auditing',
          onClick: () => void handleCancel(record),
        },
        {
          key: 'release',
          label: '发布',
          hidden:
            !can('miniprogram:version:release') ||
            record.auditStatus !== 'pass' ||
            record.releaseStatus !== 'unreleased',
          danger: true,
          onClick: () => handleRelease(record),
        },
        {
          key: 'gray',
          label: '灰度发布',
          hidden:
            !can('miniprogram:version:release') ||
            record.auditStatus !== 'pass' ||
            record.releaseStatus !== 'unreleased',
          onClick: () => {
            setGrayPercentage(50);
            setGrayTarget(record);
          },
        },
        {
          key: 'revertGray',
          label: '取消灰度',
          hidden: !can('miniprogram:version:release') || record.releaseStatus !== 'gray',
          danger: true,
          onClick: () => handleRevertGray(record),
        },
        {
          key: 'rollback',
          label: '回退版本',
          danger: true,
          hidden: !can('miniprogram:version:release') || !record.isOnline,
          onClick: () => handleRollback(record),
        },
        deleteAction({
          hidden:
            !can('miniprogram:version:delete') ||
            record.releaseStatus === 'released' ||
            record.releaseStatus === 'gray',
          title: `确定要删除版本「${record.version}」？`,
          content: '删除后本地版本记录移除，不影响已上传到微信的代码版本。',
          run: () => deleteMutation.mutateAsync([record.id]),
        }),
      ],
    }),
  ];

  return (
    <div className="page-container">
      <ListSearchToolbar
        page={page}
        filters={['keyword', 'auditStatus', 'releaseStatus', ['startTime', 'endTime']]}
        extraFilters={
          <MiniprogramAccountSwitcher
            accounts={accounts}
            value={currentId}
            onChange={setCurrentId}
            loading={accountsLoading}
          />
        }
        create={
          <>
            <CreateButton permission="miniprogram:version:create" disabled={!currentId} onClick={modal.openCreate} />
            {can('miniprogram:tester:list') && (
              <Button disabled={!currentId} onClick={() => setTesterVisible(true)}>
                体验成员
              </Button>
            )}
          </>
        }
        actions={
          can('miniprogram:version:release') && (
            <Button
              disabled={!currentId}
              loading={syncOnlineMutation.isPending}
              onClick={() => {
                if (!currentId) return;
                syncOnlineMutation.mutate(
                  { params: { accountId: currentId } },
                  {
                    onSuccess: ({ onlineVersion }) => {
                      if (onlineVersion) Toast.success(`微信线上版本：${onlineVersion}`);
                      else Toast.info('微信未返回线上版本');
                    },
                  },
                );
              }}
            >
              同步线上版本
            </Button>
          )
        }
        filterTitle="版本筛选"
      />

      <MiniprogramAccountRequiredBanner loading={accountsLoading} accountCount={accounts.length} />

      <ConfigurableTable columns={columns} onChange={(change) => changeSort(change, page.resetPage)} {...tableProps} />

      <EditFormModal modal={modal} width={520}>
        <Form.Input
          field="version"
          label="版本号"
          placeholder="与微信上传代码时的版本号一致，如 1.2.0"
          rules={[{ required: true, message: '请输入版本号' }]}
        />
        <Form.TextArea field="description" label="版本描述" rows={3} placeholder="版本更新说明（选填）" />
      </EditFormModal>

      <AppModal
        title={grayTarget ? `灰度发布：${grayTarget.version}` : '灰度发布'}
        visible={!!grayTarget}
        width={440}
        onCancel={() => setGrayTarget(null)}
        footer={
          <ModalFooter
            onCancel={() => setGrayTarget(null)}
            onOk={() => void handleGray()}
            loading={grayMutation.isPending}
            okText="开启灰度"
          />
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span style={{ color: 'var(--semi-color-text-2)' }}>
            灰度比例为 1–100，100 表示全量发布。灰度期间可随时取消灰度。
          </span>
          <InputNumber
            style={{ width: '100%' }}
            min={1}
            max={100}
            precision={0}
            value={grayPercentage}
            onChange={(value) => setGrayPercentage(typeof value === 'number' ? value : 1)}
            placeholder="灰度比例（%）"
          />
        </div>
      </AppModal>

      <AppModal
        title="体验成员"
        visible={testerVisible}
        width={600}
        footer={null}
        onCancel={() => setTesterVisible(false)}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {can('miniprogram:tester:bind') && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <Input value={testerWechatId} onChange={setTesterWechatId} placeholder="体验者微信号" maxLength={128} />
              <Input value={testerRemark} onChange={setTesterRemark} placeholder="备注（选填）" maxLength={256} />
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <Button
                  theme="solid"
                  type="primary"
                  loading={bindTesterMutation.isPending}
                  onClick={() => void handleBindTester()}
                >
                  绑定体验成员
                </Button>
              </div>
            </div>
          )}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 320, overflow: 'auto' }}>
            {testersQuery.isFetching && testers.length === 0 ? (
              <div style={{ padding: 16, textAlign: 'center', color: 'var(--semi-color-text-2)' }}>加载中…</div>
            ) : testers.length === 0 ? (
              <div style={{ padding: 16, textAlign: 'center', color: 'var(--semi-color-text-2)' }}>暂无体验成员</div>
            ) : (
              testers.map((tester) => (
                <div
                  key={tester.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    padding: '8px 12px',
                    borderRadius: 'var(--semi-border-radius-medium)',
                    background: 'var(--semi-color-fill-0)',
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <span>{tester.wechatId}</span>
                    <span style={{ fontSize: 12, color: 'var(--semi-color-text-2)' }}>{tester.remark || '无备注'}</span>
                  </div>
                  {can('miniprogram:tester:unbind') && (
                    <Button
                      size="small"
                      type="danger"
                      theme="borderless"
                      loading={unbindTesterMutation.isPending}
                      onClick={() => void handleUnbindTester(tester.id)}
                    >
                      解绑
                    </Button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </AppModal>
    </div>
  );
}
