import { Col, Form, Row, Tag } from '@douyinfe/semi-ui';
import type { ColumnProps } from '@douyinfe/semi-ui/lib/es/table';
import { LICENSE_FEATURE_LABELS, LICENSE_FEATURE_OPTIONS, type LicenseFeatureKey } from '@zenith/shared/licensing';
import {
  billingPlanContract,
  BILLING_INTERVAL_LABELS,
  BILLING_PLAN_VISIBILITY_LABELS,
  BILLING_PLAN_VISIBILITY_OPTIONS,
  type BillingPlan,
  type BillingPlanVisibility,
  type CreateBillingPlanInput,
} from '@zenith/shared/billing';
import ConfigurableTable from '@/components/ConfigurableTable';
import { EditFormSheet } from '@/components/EditFormModal';
import { ListSearchToolbar, useCrudOperationColumn } from '@/components/list-page';
import { CreateButton } from '@/components/toolbar-controls';
import { useEditModal } from '@/hooks/useEditModal';
import { useListPage } from '@/hooks/useListPage';
import { renderEllipsis } from '@/utils/table-columns';
import {
  useBillingPlanDetail,
  useBillingPlanList,
  useCreateBillingPlan,
  useDeleteBillingPlan,
  usePublishBillingPlanVersion,
  useUpdateBillingPlan,
} from '@/hooks/queries/billing';

interface PlanFormValues {
  code: string;
  name: string;
  description?: string;
  tier: number;
  visibility: BillingPlanVisibility;
  sort?: number;
  remark?: string;
  trialDays: number;
  features: string[];
  quotas?: {
    maxUsers?: number | null;
    storageBytes?: number | null;
    aiTokensMonthly?: number | null;
    apiRequestsMonthly?: number | null;
  };
  monthlyAmount: number;
  yearlyAmount: number;
  includedSeats: number;
  seatUnitAmount: number;
  currency: string;
}

function formatYuan(amount: number | null | undefined): string {
  if (amount == null) return '—';
  return `¥${(amount / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2 })}`;
}

export default function BillingPlansPage() {
  const page = useListPage({
    urlKey: 'list',
    contract: billingPlanContract,
    useList: useBillingPlanList,
  });
  const { tableProps } = page;

  const createMutation = useCreateBillingPlan();
  const updateMutation = useUpdateBillingPlan();
  const publishMutation = usePublishBillingPlanVersion();
  const deleteMutation = useDeleteBillingPlan();

  const saveMutation = {
    mutateAsync: async ({ id, values }: { id?: number; values: CreateBillingPlanInput }) => {
      const version = {
        trialDays: values.trialDays,
        features: values.features as LicenseFeatureKey[],
        quotas: values.quotas ?? undefined,
        monthlyAmount: values.monthlyAmount,
        yearlyAmount: values.yearlyAmount,
        includedSeats: values.includedSeats,
        seatUnitAmount: values.seatUnitAmount,
        currency: values.currency || 'CNY',
      };
      if (id === undefined) {
        return createMutation.mutateAsync({
          body: {
            code: values.code,
            name: values.name,
            description: values.description,
            tier: values.tier,
            visibility: values.visibility,
            sort: values.sort ?? 0,
            remark: values.remark,
            ...version,
          },
        });
      }
      await updateMutation.mutateAsync({
        params: { id },
        body: {
          name: values.name,
          description: values.description,
          tier: values.tier,
          visibility: values.visibility,
          sort: values.sort,
          remark: values.remark,
        },
      });
      return publishMutation.mutateAsync({ params: { id }, body: version });
    },
    isPending: createMutation.isPending || updateMutation.isPending || publishMutation.isPending,
  };

  const modal = useEditModal<BillingPlan, PlanFormValues, CreateBillingPlanInput>({
    entityName: '套餐',
    save: saveMutation,
    useDetail: useBillingPlanDetail,
    defaults: {
      visibility: 'public',
      tier: 1,
      sort: 0,
      trialDays: 14,
      features: ['workflow', 'wiki'],
      quotas: { maxUsers: 20, storageBytes: null, aiTokensMonthly: null, apiRequestsMonthly: null },
      monthlyAmount: 9900,
      yearlyAmount: 99000,
      includedSeats: 20,
      seatUnitAmount: 5000,
      currency: 'CNY',
    },
    toValues: (plan) => ({
      code: plan.code,
      name: plan.name,
      description: plan.description ?? '',
      tier: plan.tier,
      visibility: plan.visibility,
      sort: plan.sort,
      remark: plan.remark ?? '',
      trialDays: plan.currentVersion?.trialDays ?? 14,
      features: plan.currentVersion?.features ?? [],
      quotas: plan.currentVersion?.quotas ?? undefined,
      monthlyAmount: plan.currentVersion?.monthlyAmount ?? 0,
      yearlyAmount: plan.currentVersion?.yearlyAmount ?? 0,
      includedSeats: plan.currentVersion?.includedSeats ?? 20,
      seatUnitAmount: plan.currentVersion?.seatUnitAmount ?? 0,
      currency: plan.currentVersion?.currency ?? 'CNY',
    }),
    labelWidth: 120,
  });

  const operationColumn = useCrudOperationColumn<BillingPlan>({
    permission: 'billing:plan',
    edit: modal,
    remove: (record) => deleteMutation.mutateAsync({ params: { id: record.id } }),
    label: (record) => record.name,
    title: '确认删除套餐？',
    content: '删除后历史订阅记录仍会保留引用，但无法再新订阅该套餐',
    editLabel: '编辑并发布新版本',
    width: 190,
    desktopInlineKeys: ['edit', 'delete'],
  });

  const columns: ColumnProps<BillingPlan>[] = [
    { title: '套餐名称', dataIndex: 'name', width: 160, render: renderEllipsis },
    { title: '编码', dataIndex: 'code', width: 130, render: renderEllipsis },
    { title: '等级', dataIndex: 'tier', width: 70 },
    {
      title: '可见性',
      dataIndex: 'visibility',
      width: 90,
      render: (v: BillingPlanVisibility) => (
        <Tag color={v === 'public' ? 'green' : 'grey'}>{BILLING_PLAN_VISIBILITY_LABELS[v] ?? v}</Tag>
      ),
    },
    {
      key: 'currentVersionNumber',
      title: '当前版本',
      dataIndex: 'currentVersion',
      width: 100,
      render: (_v, record) => (record.currentVersion ? `v${record.currentVersion.version}` : '未发布'),
    },
    {
      key: 'currentVersionTrialDays',
      title: '试用天数',
      dataIndex: 'currentVersion',
      width: 90,
      render: (_v, record) => record.currentVersion?.trialDays ?? '—',
    },
    {
      key: 'currentVersionPrice',
      title: '价格',
      dataIndex: 'currentVersion',
      width: 230,
      render: (_v, record) => {
        const version = record.currentVersion;
        if (!version) return '—';
        return (
          <div>
            <div>
              月付 {formatYuan(version.monthlyAmount)} / {BILLING_INTERVAL_LABELS.month}
            </div>
            <div>
              年付 {formatYuan(version.yearlyAmount)} / {BILLING_INTERVAL_LABELS.year}
            </div>
          </div>
        );
      },
    },
    {
      key: 'currentVersionSeats',
      title: '包含席位 / 加席单价',
      dataIndex: 'currentVersion',
      width: 170,
      render: (_v, record) =>
        record.currentVersion
          ? `${record.currentVersion.includedSeats} 席 / ${formatYuan(record.currentVersion.seatUnitAmount)}`
          : '—',
    },
    {
      key: 'currentVersionFeatures',
      title: '功能',
      dataIndex: 'currentVersion',
      width: 260,
      render: (_v, record) => {
        const features = record.currentVersion?.features ?? [];
        if (features.length === 0) return '—';
        return (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
            {features.map((feature) => (
              <Tag key={feature} size="small">
                {LICENSE_FEATURE_LABELS[feature as LicenseFeatureKey] ?? feature}
              </Tag>
            ))}
          </div>
        );
      },
    },
    operationColumn,
  ];

  return (
    <div className="page-container">
      <ListSearchToolbar
        page={page}
        filters={['keyword', 'status', 'visibility']}
        create={<CreateButton permission="billing:plan:create" onClick={modal.openCreate} />}
        filterTitle="套餐筛选"
        actionTitle="套餐操作"
      />
      <ConfigurableTable<BillingPlan> columns={columns} {...tableProps} />

      <EditFormSheet modal={modal} width={760}>
        <Row gutter={16}>
          <Col span={12}>
            <Form.Input
              field="name"
              label="套餐名称"
              placeholder="例如：专业版"
              rules={[{ required: true, message: '请输入套餐名称' }]}
            />
          </Col>
          <Col span={12}>
            <Form.Input
              field="code"
              label="套餐编码"
              placeholder="例如：professional"
              rules={[{ required: true, message: '请输入套餐编码' }]}
              disabled={modal.isEdit}
            />
          </Col>
        </Row>
        <Row gutter={16}>
          <Col span={8}>
            <Form.InputNumber field="tier" label="套餐等级" min={0} style={{ width: '100%' }} />
          </Col>
          <Col span={8}>
            <Form.Select
              field="visibility"
              label="可见性"
              optionList={BILLING_PLAN_VISIBILITY_OPTIONS}
              style={{ width: '100%' }}
            />
          </Col>
          <Col span={8}>
            <Form.InputNumber field="sort" label="排序" min={0} style={{ width: '100%' }} />
          </Col>
        </Row>
        <Form.Input field="description" label="套餐描述" placeholder="展示在套餐对比页" />
        <Row gutter={16}>
          <Col span={8}>
            <Form.InputNumber field="trialDays" label="试用天数" min={0} max={3650} style={{ width: '100%' }} />
          </Col>
          <Col span={8}>
            <Form.InputNumber field="includedSeats" label="包含席位" min={1} style={{ width: '100%' }} />
          </Col>
          <Col span={8}>
            <Form.InputNumber field="seatUnitAmount" label="加席单价（分/周期）" min={0} style={{ width: '100%' }} />
          </Col>
        </Row>
        <Row gutter={16}>
          <Col span={8}>
            <Form.InputNumber field="monthlyAmount" label="月付价格（分）" min={0} style={{ width: '100%' }} />
          </Col>
          <Col span={8}>
            <Form.InputNumber field="yearlyAmount" label="年付价格（分）" min={0} style={{ width: '100%' }} />
          </Col>
          <Col span={8}>
            <Form.Input field="currency" label="币种" disabled />
          </Col>
        </Row>
        <Row gutter={16}>
          <Col span={6}>
            <Form.InputNumber field="quotas.maxUsers" label="席位上限" min={1} style={{ width: '100%' }} />
          </Col>
          <Col span={6}>
            <Form.InputNumber field="quotas.storageBytes" label="存储上限（字节）" min={0} style={{ width: '100%' }} />
          </Col>
          <Col span={6}>
            <Form.InputNumber field="quotas.aiTokensMonthly" label="月度 AI Token" min={0} style={{ width: '100%' }} />
          </Col>
          <Col span={6}>
            <Form.InputNumber
              field="quotas.apiRequestsMonthly"
              label="月度 API 调用"
              min={0}
              style={{ width: '100%' }}
            />
          </Col>
        </Row>
        <Form.Select
          field="features"
          label="授权功能"
          multiple
          filter
          optionList={LICENSE_FEATURE_OPTIONS}
          style={{ width: '100%' }}
          placeholder="选择套餐包含的功能模块"
        />
        <Form.TextArea field="remark" label="备注" rows={2} />
        {modal.isEdit && (
          <div style={{ color: 'var(--semi-color-text-2)', fontSize: 12 }}>
            保存编辑会发布一个新的套餐版本，已存在的订阅仍绑定原版本，不会自动改变。
          </div>
        )}
      </EditFormSheet>
    </div>
  );
}
