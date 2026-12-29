import { Form, Toast } from '@douyinfe/semi-ui';
import { useRouter } from '@tanstack/react-router';
import type { ColumnProps } from '@douyinfe/semi-ui/lib/es/table';
import { BILLING_INTERVAL_OPTIONS, type BillingPlanPublic } from '@zenith/shared/billing';
import { LICENSE_FEATURE_LABELS, type LicenseFeatureKey } from '@zenith/shared/licensing';
import ConfigurableTable from '@/components/ConfigurableTable';
import DateTimeText from '@/components/DateTimeText';
import { EditFormSheet } from '@/components/EditFormModal';
import { useCrudOperationColumn } from '@/components/list-page';
import TenantViewRequired from '@/components/TenantViewRequired';
import { useAuth } from '@/hooks/useAuth';
import { useIsPlatformAdmin } from '@/hooks/useIsPlatformAdmin';
import { useEditModal } from '@/hooks/useEditModal';
import { useBillingSelfChangePlan, useBillingSelfOverview, usePublicBillingPlans } from '@/hooks/queries/billing';
import { overflowTagColumn, renderEllipsis } from '@/utils/table-columns';

function formatYuan(amount: number): string {
  return `¥${(amount / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2 })}`;
}

interface ChangeFormValues {
  interval: 'month' | 'year';
}

export default function BillingSelfPlansPage() {
  const isPlatformAdmin = useIsPlatformAdmin();
  const { user } = useAuth();
  if (isPlatformAdmin && user?.viewingTenantId == null) return <TenantViewRequired />;
  return <BillingSelfPlansContent />;
}

function BillingSelfPlansContent() {
  const router = useRouter();
  const plansQuery = usePublicBillingPlans();
  const overviewQuery = useBillingSelfOverview();
  const changeMutation = useBillingSelfChangePlan();
  const plans = plansQuery.data ?? [];

  const changeModal = useEditModal<
    BillingPlanPublic,
    ChangeFormValues,
    { planVersionId: number; interval: 'month' | 'year' }
  >({
    entityName: '套餐变更',
    save: {
      mutateAsync: async ({ id, values }) => {
        const plan = plans.find((item) => item.id === id);
        if (!plan) throw new Error('套餐不存在');
        const result = await changeMutation.mutateAsync({
          body: { planVersionId: plan.version.id, interval: values.interval },
        });
        if (result.invoice) {
          Toast.info(`已生成补差账单 ${result.invoice.invoiceNo}，请前往「我的账单」完成支付`);
          void router.navigate({ href: '/billing/invoices' });
        } else if (result.effectiveMode === 'period_end') {
          Toast.success(`已提交变更，将于 ${result.effectiveAt} 生效`);
        } else {
          Toast.success('套餐变更成功');
        }
        return plan;
      },
      isPending: changeMutation.isPending,
    },
    toValues: () => ({ interval: 'month' }),
    successMessage: () => null,
    labelWidth: 120,
  });

  const operationColumn = useCrudOperationColumn<BillingPlanPublic>({
    permissions: { edit: 'billing:self:manage', remove: 'billing:self:manage' },
    edit: changeModal,
    editLabel: '变更到此套餐',
    remove: false,
    width: 150,
  });

  const columns: ColumnProps<BillingPlanPublic>[] = [
    { title: '套餐名称', dataIndex: 'name', width: 150, render: renderEllipsis },
    { title: '描述', dataIndex: 'description', minWidth: 220, render: renderEllipsis },
    {
      key: 'versionPrice',
      title: '月付 / 年付',
      dataIndex: 'version',
      width: 280,
      render: (_v, record) =>
        renderEllipsis(
          `月付 ${formatYuan(record.version.monthlyAmount)} / 年付 ${formatYuan(record.version.yearlyAmount)}`,
        ),
    },
    {
      key: 'versionTrialDays',
      title: '试用天数',
      dataIndex: 'version',
      width: 90,
      render: (_v, record) => `${record.version.trialDays} 天`,
    },
    {
      key: 'versionIncludedSeats',
      title: '包含席位',
      dataIndex: 'version',
      width: 100,
      render: (_v, record) => `${record.version.includedSeats} 席`,
    },
    {
      ...overflowTagColumn<BillingPlanPublic>({
        title: '功能',
        dataIndex: 'version',
        width: 300,
        contentWidth: 268,
        tagSize: 'small',
        popoverWidth: 260,
        getItems: (_value, record) =>
          record.version.features.map((feature) => ({
            key: feature,
            label: LICENSE_FEATURE_LABELS[feature as LicenseFeatureKey] ?? feature,
          })),
      }),
      key: 'versionFeatures',
    },
    operationColumn,
  ];

  return (
    <div className="page-container">
      <ConfigurableTable<BillingPlanPublic>
        columns={columns}
        dataSource={plans}
        loading={plansQuery.isFetching || overviewQuery.isFetching}
        rowKey="id"
        pagination={false}
      />
      <EditFormSheet modal={changeModal} width={520}>
        <div style={{ marginBottom: 12, color: 'var(--semi-color-text-2)' }}>
          当前套餐：{overviewQuery.data?.subscription?.planName ?? '未订阅'}
          {overviewQuery.data?.subscription?.currentPeriodEnd ? (
            <>
              ，本周期至 <DateTimeText value={overviewQuery.data.subscription.currentPeriodEnd} mode="absolute" />
            </>
          ) : (
            ''
          )}
        </div>
        <Form.Select
          field="interval"
          label="计费周期"
          optionList={BILLING_INTERVAL_OPTIONS}
          style={{ width: '100%' }}
          rules={[{ required: true, message: '请选择计费周期' }]}
          extraText="升配立即折算生成补差账单，降配与周期切换在当前周期结束后生效"
        />
      </EditFormSheet>
    </div>
  );
}
