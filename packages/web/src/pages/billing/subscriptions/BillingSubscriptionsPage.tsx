import { Col, Form, Row, Tag, Toast } from '@douyinfe/semi-ui';
import type { ColumnProps } from '@douyinfe/semi-ui/lib/es/table';
import {
  billingSubscriptionContract,
  BILLING_INTERVAL_LABELS,
  BILLING_INTERVAL_OPTIONS,
  BILLING_SUBSCRIPTION_STATUS_LABELS,
  type BillingSubscription,
  type BillingSubscriptionStatus,
  type CreateBillingSubscriptionInput,
} from '@zenith/shared/billing';
import ConfigurableTable from '@/components/ConfigurableTable';
import { EditFormSheet } from '@/components/EditFormModal';
import { ListSearchToolbar, useCrudOperationColumn } from '@/components/list-page';
import { CreateButton } from '@/components/toolbar-controls';
import { useEditModal } from '@/hooks/useEditModal';
import { useListPage } from '@/hooks/useListPage';
import { usePermission } from '@/hooks/usePermission';
import { useAllTenants } from '@/hooks/queries/tenants';
import { usePublicBillingPlans } from '@/hooks/queries/billing';
import {
  useBillingSubscriptionList,
  useCancelBillingSubscription,
  useCreateBillingSubscription,
  useExtendBillingSubscription,
  useReactivateBillingSubscription,
  useSetBillingSubscriptionStatus,
} from '@/hooks/queries/billing';
import { renderEllipsis } from '@/utils/table-columns';
import { confirmDangerAsync } from '@/utils/confirm';

interface AssignFormValues {
  tenantId: number;
  planCode: string;
  interval: 'month' | 'year';
  trialDays?: number;
  seats?: number;
}

interface ExtendFormValues {
  days: number;
}

const STATUS_TAG_COLORS: Record<BillingSubscriptionStatus, 'green' | 'blue' | 'orange' | 'red' | 'grey'> = {
  trialing: 'blue',
  active: 'green',
  past_due: 'orange',
  suspended: 'red',
  expired: 'grey',
  canceled: 'grey',
};

export default function BillingSubscriptionsPage() {
  const { hasPermission } = usePermission();
  const page = useListPage({
    urlKey: 'list',
    contract: billingSubscriptionContract,
    useList: useBillingSubscriptionList,
  });
  const { tableProps } = page;

  const tenantsQuery = useAllTenants();
  const tenantOptions = (tenantsQuery.data ?? []).map((tenant) => ({
    value: tenant.id,
    label: `${tenant.name}（${tenant.code}）`,
  }));
  const plansQuery = usePublicBillingPlans();
  const planOptions = (plansQuery.data ?? []).map((plan) => ({
    value: plan.code,
    label: `${plan.name}（${plan.code}）`,
  }));

  const createMutation = useCreateBillingSubscription();
  const extendMutation = useExtendBillingSubscription();
  const cancelMutation = useCancelBillingSubscription();
  const reactivateMutation = useReactivateBillingSubscription();
  const statusMutation = useSetBillingSubscriptionStatus();

  const assignModal = useEditModal<BillingSubscription, AssignFormValues, CreateBillingSubscriptionInput>({
    entityName: '租户订阅',
    save: {
      mutateAsync: ({ values }) => createMutation.mutateAsync({ body: values }),
      isPending: createMutation.isPending,
    },
    defaults: { interval: 'month', planCode: 'professional' },
    labelWidth: 100,
  });

  const extendModal = useEditModal<BillingSubscription, ExtendFormValues, { days: number }>({
    entityName: '订阅有效期',
    save: {
      mutateAsync: async ({ id, values }) => {
        if (id === undefined) throw new Error('缺少订阅 ID');
        return extendMutation.mutateAsync({ params: { id }, body: values });
      },
      isPending: extendMutation.isPending,
    },
    defaults: { days: 30 },
    successMessage: () => '订阅已延长',
    labelWidth: 100,
  });

  const canManage = hasPermission('billing:subscription:manage');

  const operationColumn = useCrudOperationColumn<BillingSubscription>({
    permissions: { edit: 'billing:subscription:manage', remove: 'billing:subscription:manage' },
    edit: (record) => extendModal.openEdit(record),
    editLabel: '延长有效期',
    remove: false,
    extraBetween: (record) => [
      ...(record.status === 'suspended'
        ? [
            {
              key: 'resume',
              label: '恢复服务',
              hidden: !canManage,
              onClick: async () => {
                await reactivateMutation.mutateAsync({ params: { id: record.id } });
                Toast.success('订阅已恢复');
              },
            },
          ]
        : [
            {
              key: 'suspend',
              label: '停服',
              hidden: !canManage || record.status === 'canceled',
              onClick: async () => {
                if (
                  !(await confirmDangerAsync({
                    title: `确认停服租户「${record.tenantName ?? record.tenantId}」？`,
                    content: '停服后租户仅能访问认证与计费页面，业务接口将被拦截。',
                    okText: '确认停服',
                  }))
                )
                  return;
                await statusMutation.mutateAsync({ params: { id: record.id }, body: { status: 'suspended' } });
                Toast.success('订阅已停服');
              },
            },
          ]),
      {
        key: 'cancel',
        label: record.cancelAtPeriodEnd ? '恢复续费' : '取消续费',
        hidden: !canManage || record.status === 'canceled',
        onClick: async () => {
          if (record.cancelAtPeriodEnd) {
            await reactivateMutation.mutateAsync({ params: { id: record.id } });
            Toast.success('已恢复自动续费');
            return;
          }
          await cancelMutation.mutateAsync({ params: { id: record.id }, body: { immediate: false } });
          Toast.success('已设置到期不续费');
        },
      },
    ],
    width: 300,
    desktopInlineKeys: ['edit', 'suspend', 'resume', 'cancel'],
  });

  const columns: ColumnProps<BillingSubscription>[] = [
    { title: '租户', dataIndex: 'tenantName', width: 170, render: renderEllipsis },
    { title: '套餐', dataIndex: 'planName', width: 140, render: renderEllipsis },
    {
      title: '状态',
      dataIndex: 'status',
      width: 100,
      render: (value: BillingSubscriptionStatus) => (
        <Tag color={STATUS_TAG_COLORS[value] ?? 'grey'}>{BILLING_SUBSCRIPTION_STATUS_LABELS[value] ?? value}</Tag>
      ),
    },
    {
      title: '周期',
      dataIndex: 'interval',
      width: 80,
      render: (value: 'month' | 'year') => BILLING_INTERVAL_LABELS[value] ?? value,
    },
    { title: '席位', dataIndex: 'seats', width: 80 },
    {
      title: '当前周期',
      dataIndex: 'currentPeriodEnd',
      width: 220,
      render: (_v, record) => (
        <div>
          <div>起：{record.currentPeriodStart ?? '—'}</div>
          <div>止：{record.currentPeriodEnd ?? '—'}</div>
        </div>
      ),
    },
    {
      title: '试用结束',
      dataIndex: 'trialEndsAt',
      width: 170,
      render: (value: string | null | undefined) => value ?? '—',
    },
    {
      title: '续费',
      dataIndex: 'cancelAtPeriodEnd',
      width: 110,
      render: (value: boolean) => (value ? <Tag color="orange">到期不续费</Tag> : <Tag>自动续费</Tag>),
    },
    operationColumn,
  ];

  return (
    <div className="page-container">
      <ListSearchToolbar
        page={page}
        filters={['keyword', 'status']}
        create={
          <CreateButton permission="billing:subscription:manage" onClick={assignModal.openCreate}>
            分配订阅
          </CreateButton>
        }
        filterTitle="订阅筛选"
        actionTitle="订阅操作"
      />
      <ConfigurableTable<BillingSubscription> columns={columns} {...tableProps} />

      <EditFormSheet modal={assignModal} width={560}>
        <Form.Select
          field="tenantId"
          label="租户"
          optionList={tenantOptions}
          loading={tenantsQuery.isFetching}
          filter
          style={{ width: '100%' }}
          rules={[{ required: true, message: '请选择租户' }]}
        />
        <Form.Select
          field="planCode"
          label="套餐"
          optionList={planOptions}
          loading={plansQuery.isFetching}
          filter
          style={{ width: '100%' }}
          rules={[{ required: true, message: '请选择套餐' }]}
        />
        <Row gutter={16}>
          <Col span={12}>
            <Form.Select
              field="interval"
              label="计费周期"
              optionList={BILLING_INTERVAL_OPTIONS}
              style={{ width: '100%' }}
            />
          </Col>
          <Col span={12}>
            <Form.InputNumber field="trialDays" label="试用天数（覆盖）" min={0} max={3650} style={{ width: '100%' }} />
          </Col>
        </Row>
        <Form.InputNumber field="seats" label="席位数（覆盖）" min={1} max={1_000_000} style={{ width: '100%' }} />
      </EditFormSheet>

      <EditFormSheet modal={extendModal} width={420}>
        <Form.InputNumber
          field="days"
          label="延长天数"
          min={1}
          max={3650}
          style={{ width: '100%' }}
          rules={[{ required: true, message: '请输入延长天数' }]}
        />
      </EditFormSheet>
    </div>
  );
}
