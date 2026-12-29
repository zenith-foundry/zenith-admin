import { useRef, useState } from 'react';
import { Button, Col, Divider, Form, Modal, Row, Tag } from '@douyinfe/semi-ui';
import { tenantContract, type CreateTenantInput, type Tenant } from '@zenith/shared/identity';
import {
  BILLING_INTERVAL_OPTIONS,
  BILLING_SUBSCRIPTION_STATUS_LABELS,
  type BillingSubscriptionStatus,
} from '@zenith/shared/billing';
import ExportButton from '@/components/ExportButton';
import ConfigurableTable from '@/components/ConfigurableTable';
import { usePermission } from '@/hooks/usePermission';
import { useEditModal } from '@/hooks/useEditModal';
import { useSensitiveFormFields } from '@/hooks/useSensitiveFormFields';
import { SensitiveFormInput, SensitiveText } from '@/components/sensitive';
import type { ColumnProps } from '@douyinfe/semi-ui/lib/es/table';
import { createdAtColumn, dateTimeColumn, renderEllipsis } from '@/utils/table-columns';
import { useDictItems } from '@/hooks/useDictItems';
import { useDeleteTenants, useSaveTenant, useTenantDetail, useTenantList } from '@/hooks/queries/tenants';
import { usePublicBillingPlans } from '@/hooks/queries/billing';
import { CreateButton } from '@/components/toolbar-controls';
import { ListSearchToolbar, useStatusToggle, useCrudOperationColumn } from '@/components/list-page';
import { copyTextWithToast } from '@/utils/clipboard';
import { useListPage } from '@/hooks/useListPage';
import { EditFormSheet } from '@/components/EditFormModal';
import { FormPasswordInput } from '@/components/PasswordInput';
import TenantOverviewSheet from './TenantOverviewSheet';

interface TenantFormValues extends Partial<
  Omit<CreateTenantInput, 'contactName' | 'contactPhone' | 'logo' | 'remark'>
> {
  contactName?: string | null;
  contactPhone?: string | null;
  logo?: string | null;
  remark?: string | null;
}

export default function TenantsPage() {
  const { hasPermission } = usePermission();
  const { options: statusOptions } = useDictItems('common_status');
  const page = useListPage({ urlKey: 'list', contract: tenantContract, useList: useTenantList });
  const { tableProps, filterQuery } = page;

  const saveMutation = useSaveTenant();
  const sensitiveFieldsRef = useRef<ReturnType<typeof useSensitiveFormFields<Tenant>> | null>(null);
  const tenantModal = useEditModal<Tenant, TenantFormValues, Partial<CreateTenantInput>>({
    entityName: '租户',
    save: saveMutation,
    useDetail: useTenantDetail,
    defaults: { status: 'enabled', interval: 'month', planCode: 'professional' },
    beforeSave: (rawValues) => {
      const control = sensitiveFieldsRef.current;
      const values = (
        control ? control.strip(rawValues as unknown as Record<string, unknown>) : rawValues
      ) as TenantFormValues;
      const payload: Partial<CreateTenantInput> = {
        name: values.name,
        code: values.code,
        contactName: values.contactName ?? undefined,
        contactPhone: values.contactPhone ?? undefined,
        logo: values.logo ?? undefined,
        remark: values.remark ?? undefined,
        status: values.status,
        planCode: values.planCode ?? undefined,
        interval: values.interval ?? 'month',
        trialDays: values.trialDays ?? undefined,
        adminUsername: values.adminUsername ?? undefined,
        adminPassword: values.adminPassword ?? undefined,
        adminNickname: values.adminNickname ?? undefined,
        adminEmail: values.adminEmail ?? undefined,
      };
      if (!('contactPhone' in values)) delete payload.contactPhone;
      return payload;
    },
    onSaved: (saved, { isEdit }) => {
      if (!isEdit && saved?.initialAdmin) showInitialAdminModal(saved.name, saved.initialAdmin);
    },
  });
  const editingTenant = tenantModal.editing;
  const sensitiveFields = useSensitiveFormFields<Tenant>({
    entity: 'Tenant',
    fields: ['contactPhone'],
    record: editingTenant,
  });
  sensitiveFieldsRef.current = sensitiveFields;

  const plansQuery = usePublicBillingPlans();
  const planOptions = (plansQuery.data ?? []).map((plan) => ({
    value: plan.code,
    label: `${plan.name}（${plan.code}）`,
  }));
  const [statsVisible, setStatsVisible] = useState(false);
  const [statsTenant, setStatsTenant] = useState<Tenant | null>(null);

  const toggleStatusMutation = useSaveTenant();
  const deleteMutation = useDeleteTenants();
  const status = useStatusToggle<Tenant>({
    toggle: (tenant, enabled) =>
      toggleStatusMutation.mutateAsync({ id: tenant.id, values: { status: enabled ? 'enabled' : 'disabled' } }),
    confirmDisable: (tenant) => ({
      danger: true,
      title: `确认禁用租户「${tenant.name}」？`,
      content: '禁用后该租户下的用户将无法登录。',
      okText: '确认禁用',
    }),
    disabled: !hasPermission('system:tenant:update'),
  });

  function showInitialAdminModal(tenantName: string, admin: { username: string; email: string; password: string }) {
    Modal.success({
      title: `租户「${tenantName}」管理员已初始化`,
      width: 460,
      okText: '我已保存',
      content: (
        <div style={{ lineHeight: 2 }}>
          <div>
            用户名：<strong>{admin.username}</strong>
          </div>
          <div>
            邮箱：<strong>{admin.email}</strong>
          </div>
          <div>
            初始密码：<strong style={{ fontFamily: 'monospace' }}>{admin.password}</strong>
            <Button
              size="small"
              theme="borderless"
              style={{ marginLeft: 8 }}
              onClick={() => {
                void copyTextWithToast(admin.password);
              }}
            >
              复制
            </Button>
          </div>
          <div style={{ color: 'var(--semi-color-warning)', marginTop: 8 }}>初始密码仅展示一次，请尽快登录并修改。</div>
        </div>
      ),
    });
  }

  const openStats = (tenant: Tenant) => {
    setStatsTenant(tenant);
    setStatsVisible(true);
  };

  const operationColumn = useCrudOperationColumn<Tenant>({
    permission: 'system:tenant',
    edit: (row) => {
      tenantModal.openEdit(row);
    },
    remove: deleteMutation,
    title: '确认删除租户？',
    content: '删除后租户下的所有数据将被级联清理',
    extra: (row) => [
      {
        key: 'stats',
        label: '概览',
        onClick: () => {
          openStats(row);
        },
      },
    ],
    width: 210,
    desktopInlineKeys: ['stats', 'edit', 'delete'],
  });

  const columns: ColumnProps<Tenant>[] = [
    { title: '租户名称', dataIndex: 'name', minWidth: 160, render: renderEllipsis },
    { title: '租户编码', dataIndex: 'code', width: 140, render: renderEllipsis },
    { title: '联系人', dataIndex: 'contactName', width: 120, render: renderEllipsis },
    {
      title: '联系电话',
      dataIndex: 'contactPhone',
      width: 160,
      render: (v: string | null | undefined, record: Tenant) => (
        <SensitiveText entity="Tenant" id={record.id} field="contactPhone" value={v} />
      ),
    },
    {
      title: '席位',
      dataIndex: 'userCount',
      width: 120,
      align: 'right',
      render: (v: number | undefined, record: Tenant) => {
        const used = v ?? 0;
        const max = record.seatLimit;
        if (max == null) return <span>{used} / 不限</span>;
        return (
          <span>
            {used} / {max}
          </span>
        );
      },
    },
    { title: '当前套餐', dataIndex: 'planName', width: 140, render: (v) => renderEllipsis(v || '未订阅') },
    {
      title: '订阅状态',
      dataIndex: 'subscriptionStatus',
      width: 110,
      render: (value: string | null | undefined) =>
        value ? <Tag>{BILLING_SUBSCRIPTION_STATUS_LABELS[value as BillingSubscriptionStatus] ?? value}</Tag> : '—',
    },
    dateTimeColumn('当前周期结束', 'currentPeriodEnd', { empty: '—' }),
    createdAtColumn,
    status.column(),
    operationColumn,
  ];

  return (
    <div className="page-container">
      <ListSearchToolbar
        page={page}
        filters={['keyword', 'status']}
        create={<CreateButton permission="system:tenant:create" onClick={tenantModal.openCreate} />}
        actions={<ExportButton entity="system.tenants" query={filterQuery} />}
        filterTitle="租户筛选"
        actionTitle="租户操作"
      />

      <ConfigurableTable<Tenant> columns={columns} {...tableProps} />

      <EditFormSheet modal={tenantModal} width={660}>
        <Row gutter={16}>
          <Col span={12}>
            <Form.Input
              field="name"
              label="租户名称"
              placeholder="请输入租户名称"
              rules={[{ required: true, message: '请输入租户名称' }]}
            />
          </Col>
          <Col span={12}>
            <Form.Input
              field="code"
              label="租户编码"
              placeholder="请输入租户编码"
              rules={[{ required: true, message: '请输入租户编码' }]}
              disabled={!!editingTenant}
            />
          </Col>
        </Row>
        <Row gutter={16}>
          <Col span={12}>
            <Form.Input field="contactName" label="联系人" placeholder="请输入联系人" />
          </Col>
          <Col span={12}>
            <SensitiveFormInput
              control={sensitiveFields}
              field="contactPhone"
              label="联系电话"
              placeholder="请输入联系电话"
            />
          </Col>
        </Row>
        <Row gutter={16}>
          <Col span={12}>
            <Form.Select
              field="status"
              label="状态"
              style={{ width: '100%' }}
              optionList={statusOptions}
              placeholder="请选择状态"
            />
          </Col>
          <Col span={12}>
            <Form.Select
              field="interval"
              label="计费周期"
              style={{ width: '100%' }}
              optionList={BILLING_INTERVAL_OPTIONS}
              disabled={!!editingTenant}
            />
          </Col>
        </Row>
        {!editingTenant && (
          <>
            <Divider margin={12} align="left">
              初始订阅
            </Divider>
            <Row gutter={16}>
              <Col span={12}>
                <Form.Select
                  field="planCode"
                  label="订阅套餐"
                  style={{ width: '100%' }}
                  optionList={planOptions}
                  loading={plansQuery.isFetching}
                  placeholder="请选择初始套餐"
                  filter
                />
              </Col>
              <Col span={12}>
                <Form.InputNumber
                  field="trialDays"
                  label="试用天数（可选）"
                  min={0}
                  max={3650}
                  placeholder="默认使用套餐配置"
                  style={{ width: '100%' }}
                />
              </Col>
            </Row>
            <Divider margin={12} align="left">
              初始管理员（选填）
            </Divider>
            <Row gutter={16}>
              <Col span={12}>
                <Form.Input field="adminUsername" label="管理员账号" placeholder="不填则不自动初始化" />
              </Col>
              <Col span={12}>
                <FormPasswordInput field="adminPassword" label="初始密码" placeholder="留空自动生成" />
              </Col>
            </Row>
            <Row gutter={16}>
              <Col span={12}>
                <Form.Input field="adminNickname" label="管理员昵称" placeholder="默认：租户管理员" />
              </Col>
              <Col span={12}>
                <Form.Input field="adminEmail" label="管理员邮箱" placeholder="不填自动生成" />
              </Col>
            </Row>
          </>
        )}
        <Row gutter={16}>
          <Col span={24}>
            <Form.TextArea field="remark" label="备注" placeholder="请输入备注" rows={3} />
          </Col>
        </Row>
      </EditFormSheet>

      <TenantOverviewSheet tenant={statsTenant} visible={statsVisible} onClose={() => setStatsVisible(false)} />
    </div>
  );
}
