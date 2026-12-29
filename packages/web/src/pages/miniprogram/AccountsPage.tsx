import { miniprogramAccountSortFields } from '@zenith/shared/miniprogram';
import { useServerTableSort } from '@/utils/table-columns';
import { SECRET_PLACEHOLDER } from '@zenith/shared/core';
import { useState } from 'react';
import { Banner, Col, Form, Row, Tag, Toast, Typography } from '@douyinfe/semi-ui';
import {
  MINIPROGRAM_ENCRYPT_MODE_LABELS,
  MINIPROGRAM_ENCRYPT_MODE_OPTIONS,
  type CreateMiniprogramAccountInput,
  type MiniprogramAccount,
  type MiniprogramEncryptMode,
  miniprogramAccountContract,
} from '@zenith/shared/miniprogram';
import { usePermission } from '@/hooks/usePermission';
import { useEditModal } from '@/hooks/useEditModal';
import { useListPage } from '@/hooks/useListPage';
import { FormPasswordInput } from '@/components/PasswordInput';
import { AppModal } from '@/components/AppModal';
import { EditFormSheet } from '@/components/EditFormModal';
import { ListSearchToolbar, useCrudOperationColumn, useStatusToggle } from '@/components/list-page';
import { CreateButton } from '@/components/toolbar-controls';
import ConfigurableTable from '@/components/ConfigurableTable';
import { config } from '@/config';
import { EMPTY_PLACEHOLDER, createdAtColumn, renderEllipsis } from '@/utils/table-columns';
import {
  useDeleteMiniprogramAccounts,
  useMiniprogramAccountDetail,
  useMiniprogramAccountList,
  useMiniprogramPaymentBinding,
  useMiniprogramServerConfig,
  useSaveMiniprogramAccount,
  useSetDefaultMiniprogramAccount,
  useTestMiniprogramAccount,
} from '@/hooks/queries/miniprogram-accounts';

function buildCallbackUrl(id: number): string {
  const raw = config.apiBaseUrl ?? '';
  const base = /^https?:\/\//.test(raw) ? raw : `${globalThis.location.origin}${raw}`;
  return `${base.replace(/\/$/, '')}/api/public/miniprogram/callback/${id}`;
}

export default function AccountsPage() {
  const { hasPermission: can } = usePermission();
  const { sort, sortColumn, changeSort } = useServerTableSort(miniprogramAccountSortFields, { urlKey: 'list' });
  const page = useListPage({
    extraQuery: sort,
    urlKey: 'list',
    contract: miniprogramAccountContract,
    useList: useMiniprogramAccountList,
  });
  const { tableProps } = page;

  const [configRecord, setConfigRecord] = useState<MiniprogramAccount | null>(null);
  const serverConfigQuery = useMiniprogramServerConfig(configRecord?.id, !!configRecord);
  const [paymentRecord, setPaymentRecord] = useState<MiniprogramAccount | null>(null);
  const paymentBindingQuery = useMiniprogramPaymentBinding(paymentRecord?.id, !!paymentRecord);

  const saveMutation = useSaveMiniprogramAccount();
  const modal = useEditModal<MiniprogramAccount, Partial<CreateMiniprogramAccountInput>>({
    entityName: '小程序账号',
    save: saveMutation,
    useDetail: useMiniprogramAccountDetail,
    defaults: {
      status: 'enabled',
      isDefault: false,
      autoCreateMember: true,
      contentCheckEnabled: true,
      encryptMode: 'plaintext',
    },
    toValues: (record) => ({
      name: record.name,
      appId: record.appId,
      appSecret: '',
      originalId: record.originalId ?? undefined,
      category: record.category ?? undefined,
      token: '',
      encodingAesKey: undefined,
      encryptMode: record.encryptMode,
      isDefault: record.isDefault,
      autoCreateMember: record.autoCreateMember,
      contentCheckEnabled: record.contentCheckEnabled,
      status: record.status,
      remark: record.remark ?? undefined,
    }),
    beforeSave: (values, { isEdit }) => {
      const payload = { ...values };
      if (isEdit) {
        if (!payload.appSecret) delete payload.appSecret;
        if (!payload.token || payload.token === SECRET_PLACEHOLDER) delete payload.token;
        if (!payload.encodingAesKey || payload.encodingAesKey === SECRET_PLACEHOLDER) delete payload.encodingAesKey;
      }
      return payload;
    },
    labelWidth: 120,
  });

  const setDefaultMutation = useSetDefaultMiniprogramAccount();
  const testMutation = useTestMiniprogramAccount();
  const deleteMutation = useDeleteMiniprogramAccounts();
  const toggleStatusMutation = useSaveMiniprogramAccount();

  const status = useStatusToggle<MiniprogramAccount>({
    toggle: (record, enabled) =>
      toggleStatusMutation.mutateAsync({ id: record.id, values: { status: enabled ? 'enabled' : 'disabled' } }),
    confirmDisable: (record) => ({
      title: '确认停用',
      content: `停用后「${record.name}」将不再可用，确认停用？`,
      danger: true,
    }),
    disabled: !can('miniprogram:account:update'),
  });

  const testingId = testMutation.isPending ? (testMutation.variables?.params.id ?? null) : null;

  const handleSetDefault = async (record: MiniprogramAccount) => {
    await setDefaultMutation.mutateAsync({ params: { id: record.id } });
    Toast.success('已设为默认');
  };

  const handleTest = async (record: MiniprogramAccount) => {
    const data = await testMutation.mutateAsync({ params: { id: record.id } });
    Toast.success(data.message || '连接成功');
  };

  const operationColumn = useCrudOperationColumn<MiniprogramAccount>({
    permission: 'miniprogram:account',
    edit: modal,
    remove: deleteMutation,
    title: (record) => `确定要删除小程序账号「${record.name}」？`,
    content: '删除后本地配置与关联的用户 / 小程序码 / 订阅模板记录都会一并清理。',
    extra: (record) => [
      {
        key: 'config',
        label: '服务器配置',
        hidden: !can('miniprogram:account:token'),
        onClick: () => setConfigRecord(record),
      },
      {
        key: 'default',
        label: '设为默认',
        disabled: record.isDefault,
        hidden: !can('miniprogram:account:default'),
        onClick: () => void handleSetDefault(record),
      },
      {
        key: 'payment',
        label: '支付校验',
        hidden: !can('miniprogram:account:list'),
        onClick: () => setPaymentRecord(record),
      },
    ],
    extraBetween: (record) => [
      {
        key: 'test',
        label: testingId === record.id ? '测试中...' : '测试连接',
        loading: testingId === record.id,
        hidden: !can('miniprogram:account:token'),
        onClick: () => void handleTest(record),
      },
    ],
    width: 240,
    desktopInlineKeys: ['edit', 'test'],
    menuAriaLabel: '小程序账号操作',
  });

  const columns = [
    { title: '小程序名称', dataIndex: 'name', minWidth: 160, render: renderEllipsis, ...sortColumn('name') },
    { title: 'AppID', dataIndex: 'appId', width: 200, render: renderEllipsis },
    {
      title: '原始 ID',
      dataIndex: 'originalId',
      width: 160,
      render: (v: string | null) => v || EMPTY_PLACEHOLDER,
    },
    {
      title: '类目',
      dataIndex: 'category',
      width: 160,
      render: (v: string | null) => v || EMPTY_PLACEHOLDER,
    },
    {
      title: '默认',
      dataIndex: 'isDefault',
      width: 80,
      align: 'center' as const,
      render: (v: boolean) =>
        v ? (
          <Tag color="blue" type="light">
            默认
          </Tag>
        ) : (
          EMPTY_PLACEHOLDER
        ),
    },
    {
      title: '加密模式',
      dataIndex: 'encryptMode',
      width: 110,
      render: (v: MiniprogramEncryptMode) => MINIPROGRAM_ENCRYPT_MODE_LABELS[v],
    },
    createdAtColumn,
    status.column(),
    operationColumn,
  ];

  return (
    <div className="page-container">
      <ListSearchToolbar
        page={page}
        filters={['keyword', 'status', ['startTime', 'endTime']]}
        create={<CreateButton permission="miniprogram:account:create" onClick={modal.openCreate} />}
        filterTitle="小程序账号筛选"
      />

      <ConfigurableTable columns={columns} onChange={(change) => changeSort(change, page.resetPage)} {...tableProps} />

      <EditFormSheet modal={modal} width={780}>
        <Form.Section text="基础信息">
          <Row gutter={16}>
            <Col span={12}>
              <Form.Input
                field="name"
                label="小程序名称"
                placeholder="请输入小程序名称"
                rules={[{ required: true, message: '请输入小程序名称' }]}
              />
            </Col>
            <Col span={12}>
              <Form.Input field="originalId" label="原始 ID" placeholder="如 gh_xxxx" />
            </Col>
          </Row>
          <Row gutter={16}>
            <Col span={12}>
              <Form.Input field="category" label="服务类目" placeholder="如 IT科技-软件服务" />
            </Col>
            <Col span={12}>
              <Form.Switch field="isDefault" label="设为默认" />
            </Col>
          </Row>
          <Form.TextArea field="remark" label="备注" rows={2} placeholder="请输入备注" />
        </Form.Section>

        <Form.Section text="开发者配置（对应微信公众平台「开发管理 → 开发设置」）">
          <Row gutter={16}>
            <Col span={12}>
              <Form.Input
                field="appId"
                label="AppID"
                placeholder="请输入 AppID"
                rules={[{ required: true, message: '请输入 AppID' }]}
              />
            </Col>
            <Col span={12}>
              <FormPasswordInput
                field="appSecret"
                label="AppSecret"
                placeholder={modal.isEdit ? '不修改请留空' : '请输入 AppSecret'}
                rules={modal.isEdit ? [] : [{ required: true, message: '请输入 AppSecret' }]}
              />
            </Col>
          </Row>
          <Row gutter={16}>
            <Col span={12}>
              <FormPasswordInput
                field="token"
                label="Token"
                placeholder={modal.isEdit ? '不修改请留空' : '消息推送 Token，仅限字母数字'}
                rules={modal.isEdit ? [] : [{ required: true, message: '请输入 Token' }]}
              />
            </Col>
            <Col span={12}>
              <Form.Select
                field="encryptMode"
                label="消息加解密"
                style={{ width: '100%' }}
                optionList={MINIPROGRAM_ENCRYPT_MODE_OPTIONS}
                placeholder="请选择消息加解密方式"
              />
            </Col>
          </Row>
          <FormPasswordInput field="encodingAesKey" label="AESKey" placeholder="安全/兼容模式必填，43 位" />
        </Form.Section>

        <Form.Section text="功能开关">
          <Row gutter={16}>
            <Col span={12}>
              <Form.Switch
                field="autoCreateMember"
                label="首次登录自动创建会员"
                extraText="开启后，新用户首次登录自动创建并绑定会员"
              />
            </Col>
            <Col span={12}>
              <Form.Switch
                field="contentCheckEnabled"
                label="内容安全校验"
                extraText="开启后，发送内容前自动做敏感内容校验"
              />
            </Col>
          </Row>
        </Form.Section>
      </EditFormSheet>

      <AppModal
        title="消息推送服务器配置"
        visible={!!configRecord}
        footer={null}
        onCancel={() => setConfigRecord(null)}
        width={680}
      >
        {configRecord && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <Banner
              type="info"
              fullMode={false}
              closeIcon={null}
              description="将以下信息填入微信小程序后台「开发管理 → 开发设置 → 消息推送」，URL 需可被公网访问。"
            />
            <ConfigRow label="消息推送 URL" value={buildCallbackUrl(configRecord.id)} />
            <ConfigRow label="AppID" value={configRecord.appId} />
            <ConfigRow
              label="Token"
              value={serverConfigQuery.data?.token || '加载中…'}
              copyable={!!serverConfigQuery.data?.token}
            />
            <ConfigRow
              label="EncodingAESKey"
              value={serverConfigQuery.data?.encodingAesKey || '（未配置）'}
              copyable={!!serverConfigQuery.data?.encodingAesKey}
            />
            <ConfigRow
              label="消息加解密方式"
              value={MINIPROGRAM_ENCRYPT_MODE_LABELS[configRecord.encryptMode]}
              copyable={false}
            />
          </div>
        )}
      </AppModal>

      <AppModal
        title="支付配置校验"
        visible={!!paymentRecord}
        footer={null}
        onCancel={() => setPaymentRecord(null)}
        width={600}
      >
        {paymentRecord && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <ConfigRow label="小程序 AppID" value={paymentRecord.appId} />
            <Banner
              type={paymentBindingQuery.data?.matchedCount ? 'success' : 'warning'}
              fullMode={false}
              closeIcon={null}
              description={
                paymentBindingQuery.data
                  ? paymentBindingQuery.data.matchedCount > 0
                    ? `找到 ${paymentBindingQuery.data.matchedCount} 个微信支付渠道配置与当前小程序 AppID 一致。`
                    : '未找到 wechatAppId 与当前小程序 AppID 一致的微信支付渠道配置；小程序支付需在支付中心配置相同 AppID 的微信渠道。'
                  : '正在检查微信支付渠道配置…'
              }
            />
            {(paymentBindingQuery.data?.configs ?? []).map((configRow) => (
              <div
                key={configRow.id}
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
                <span>{configRow.name}</span>
                <span style={{ display: 'flex', gap: 6 }}>
                  <Tag color={configRow.environment === 'production' ? 'green' : 'orange'} type="light">
                    {configRow.environment === 'production' ? '生产' : '沙箱'}
                  </Tag>
                  {configRow.isDefault && (
                    <Tag color="blue" type="light">
                      默认
                    </Tag>
                  )}
                </span>
              </div>
            ))}
          </div>
        )}
      </AppModal>
    </div>
  );
}

function ConfigRow({ label, value, copyable = true }: { label: string; value: string; copyable?: boolean }) {
  return (
    <div style={{ display: 'flex', alignItems: 'baseline', gap: 12 }}>
      <span style={{ flexShrink: 0, width: 130, color: 'var(--semi-color-text-2)' }}>{label}</span>
      <Typography.Text copyable={copyable ? { content: value } : false} style={{ wordBreak: 'break-all' }}>
        {value}
      </Typography.Text>
    </div>
  );
}
