import { miniprogramQrcodeSortFields } from '@zenith/shared/miniprogram';
import { useServerTableSort } from '@/utils/table-columns';
import { useState } from 'react';
import { AppModal } from '@/components/AppModal';
import { deleteAction, ListSearchToolbar } from '@/components/list-page';
import { Form, Image, Tag, Typography } from '@douyinfe/semi-ui';
import {
  MINIPROGRAM_QRCODE_ENV_LABELS,
  MINIPROGRAM_QRCODE_ENV_OPTIONS,
  type CreateMiniprogramQrcodeInput,
  type MiniprogramQrcode,
  type MiniprogramQrcodeEnv,
  miniprogramQrcodeContract,
} from '@zenith/shared/miniprogram';
import { usePermission } from '@/hooks/usePermission';
import { useEditModal } from '@/hooks/useEditModal';
import { useListPage } from '@/hooks/useListPage';
import { useRecoverableCommand } from '@/hooks/queries/commands';
import ConfigurableTable from '@/components/ConfigurableTable';
import { createOperationColumn } from '@/components/ResponsiveTableActions';
import { CreateButton } from '@/components/toolbar-controls';
import { createdAtColumn, renderCodeEllipsis, renderEllipsis } from '@/utils/table-columns';
import {
  useDeleteMiniprogramQrcodes,
  useMiniprogramQrcodeImage,
  useMiniprogramQrcodeList,
  useSaveMiniprogramQrcode,
} from '@/hooks/queries/miniprogram-qrcodes';
import { useMiniprogramAccounts } from './useMiniprogramAccounts';
import { MiniprogramAccountRequiredBanner } from './MiniprogramAccountRequiredBanner';
import { MiniprogramAccountSwitcher } from './MiniprogramAccountSwitcher';

type QrcodeFormValues = Pick<CreateMiniprogramQrcodeInput, 'name' | 'scene' | 'page' | 'envVersion' | 'width'>;

export default function QrcodesPage() {
  const { hasPermission: can } = usePermission();
  const { accounts, currentId, setCurrentId, loading: accountsLoading } = useMiniprogramAccounts();
  const { sort, sortColumn, changeSort } = useServerTableSort(miniprogramQrcodeSortFields, { urlKey: 'list' });
  const page = useListPage({
    extraQuery: sort,
    urlKey: 'list',
    contract: miniprogramQrcodeContract,
    resetKey: currentId,
    useList: useMiniprogramQrcodeList,
    params: { accountId: currentId ?? 0 },
    enabled: !!currentId,
  });
  const { tableProps } = page;

  const [previewId, setPreviewId] = useState<number | null>(null);
  const previewQuery = useMiniprogramQrcodeImage(previewId, !!previewId);

  const createMutation = useSaveMiniprogramQrcode();
  useRecoverableCommand(miniprogramQrcodeContract.create);
  const deleteMutation = useDeleteMiniprogramQrcodes();
  const createModal = useEditModal<MiniprogramQrcode, QrcodeFormValues, Partial<CreateMiniprogramQrcodeInput>>({
    save: createMutation,
    defaults: { name: '', scene: '', envVersion: 'release', width: 430 },
    beforeSave: (values) => ({
      accountId: currentId ?? 0,
      name: values.name,
      scene: values.scene,
      page: values.page || undefined,
      envVersion: values.envVersion,
      width: values.width ?? 430,
    }),
    successMessage: () => '生成成功',
    labelWidth: 90,
  });

  const columns = [
    { title: '名称', dataIndex: 'name', minWidth: 160, render: renderEllipsis, ...sortColumn('name') },
    { title: '场景值', dataIndex: 'scene', width: 230, render: renderCodeEllipsis },
    { title: '页面', dataIndex: 'page', width: 220, render: renderEllipsis },
    {
      title: '版本',
      dataIndex: 'envVersion',
      width: 90,
      render: (v: MiniprogramQrcodeEnv) => (
        <Tag color={v === 'release' ? 'green' : 'orange'} type="light">
          {MINIPROGRAM_QRCODE_ENV_LABELS[v]}
        </Tag>
      ),
    },
    { title: '扫码次数', dataIndex: 'scanCount', width: 100, align: 'center' as const },
    createdAtColumn,
    createOperationColumn<MiniprogramQrcode>({
      width: 180,
      desktopInlineKeys: ['image', 'delete'],
      menuAriaLabel: '小程序码操作',
      actions: (record) => [
        { key: 'image', label: '查看图片', onClick: () => setPreviewId(record.id) },
        deleteAction({
          hidden: !can('miniprogram:qrcode:delete'),
          title: '确定要删除该小程序码吗？',
          content: '删除后本地记录与图片一并移除，已投放的小程序码将无法再被本系统追踪。',
          run: () => deleteMutation.mutateAsync([record.id]),
        }),
      ],
    }),
  ];

  return (
    <div className="page-container">
      <ListSearchToolbar
        page={page}
        filters={['keyword', 'envVersion', ['startTime', 'endTime']]}
        extraFilters={
          <MiniprogramAccountSwitcher
            accounts={accounts}
            value={currentId}
            onChange={setCurrentId}
            loading={accountsLoading}
          />
        }
        create={
          <CreateButton permission="miniprogram:qrcode:create" disabled={!currentId} onClick={createModal.openCreate} />
        }
        filterTitle="小程序码筛选"
      />

      <MiniprogramAccountRequiredBanner loading={accountsLoading} accountCount={accounts.length} />

      <ConfigurableTable columns={columns} onChange={(change) => changeSort(change, page.resetPage)} {...tableProps} />

      <AppModal
        title="生成小程序码"
        visible={createModal.modalProps.visible}
        width={560}
        onCancel={createModal.modalProps.onCancel}
        onOk={() => void createModal.modalProps.onOk()}
      >
        <Form {...createModal.formProps}>
          <Form.Input
            field="name"
            label="名称"
            placeholder="用于在后台标识该小程序码"
            rules={[{ required: true, message: '请输入名称' }]}
          />
          <Form.Input
            field="scene"
            label="场景值"
            placeholder="最多 32 位字母、数字、下划线或短横线"
            rules={[{ required: true, message: '请输入场景值' }]}
          />
          <Form.Input field="page" label="页面路径" placeholder="如 pages/index/index（选填）" />
          <Form.Select
            field="envVersion"
            label="版本"
            style={{ width: '100%' }}
            optionList={MINIPROGRAM_QRCODE_ENV_OPTIONS}
            placeholder="请选择跳转版本"
          />
          <Form.InputNumber field="width" label="宽度（px）" min={280} max={1280} style={{ width: '100%' }} />
        </Form>
      </AppModal>

      <AppModal
        title="小程序码图片"
        visible={!!previewId}
        footer={null}
        onCancel={() => setPreviewId(null)}
        width={420}
      >
        {previewQuery.data ? (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
            <Image
              src={`data:${previewQuery.data.contentType};base64,${previewQuery.data.base64}`}
              width={260}
              height={260}
              alt="小程序码"
            />
            <Typography.Text type="tertiary">
              沙箱账号返回演示小程序码；真实账号将展示微信生成的小程序码
            </Typography.Text>
          </div>
        ) : (
          <div style={{ padding: 24, textAlign: 'center', color: 'var(--semi-color-text-2)' }}>加载中…</div>
        )}
      </AppModal>
    </div>
  );
}
