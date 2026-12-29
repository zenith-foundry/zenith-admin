import { Tag, Toast } from '@douyinfe/semi-ui';
import type { ColumnProps } from '@douyinfe/semi-ui/lib/es/table';
import {
  billingInvoiceContract,
  BILLING_INVOICE_KIND_LABELS,
  BILLING_INVOICE_STATUS_LABELS,
  type BillingInvoice,
  type BillingInvoiceKind,
  type BillingInvoiceStatus,
} from '@zenith/shared/billing';
import ConfigurableTable from '@/components/ConfigurableTable';
import { ListSearchToolbar, useCrudOperationColumn } from '@/components/list-page';
import { useListPage } from '@/hooks/useListPage';
import { usePermission } from '@/hooks/usePermission';
import {
  useBillingInvoiceList,
  useMarkBillingInvoiceOfflinePaid,
  useVoidBillingInvoice,
} from '@/hooks/queries/billing';
import { renderEllipsis } from '@/utils/table-columns';
import { confirmDangerAsync } from '@/utils/confirm';

function formatAmount(amount: number): string {
  return `¥${(amount / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2 })}`;
}

const STATUS_COLORS: Record<BillingInvoiceStatus, 'green' | 'blue' | 'orange' | 'red' | 'grey'> = {
  draft: 'grey',
  open: 'orange',
  paid: 'green',
  void: 'grey',
  uncollectible: 'red',
  refunded: 'blue',
};

export default function BillingInvoicesPage() {
  const { hasPermission } = usePermission();
  const page = useListPage({
    urlKey: 'list',
    contract: billingInvoiceContract,
    useList: useBillingInvoiceList,
  });
  const { tableProps } = page;
  const markOfflinePaid = useMarkBillingInvoiceOfflinePaid();
  const voidMutation = useVoidBillingInvoice();
  const canManage = hasPermission('billing:invoice:manage');

  const operationColumn = useCrudOperationColumn<BillingInvoice>({
    permissions: { edit: 'billing:invoice:manage', remove: 'billing:invoice:manage' },
    edit: false,
    remove: false,
    extraBetween: (record) => [
      {
        key: 'offline-paid',
        label: '标记线下已付',
        hidden: !canManage || record.status !== 'open',
        onClick: async () => {
          if (
            !(await confirmDangerAsync({
              title: `确认账单 ${record.invoiceNo} 已线下收款？`,
              content: '确认后将核销账单并恢复/延续对应订阅。',
              okText: '确认已收款',
            }))
          )
            return;
          await markOfflinePaid.mutateAsync({ params: { id: record.id }, body: {} });
          Toast.success('已标记为线下已支付');
        },
      },
      {
        key: 'void',
        label: '作废',
        hidden: !canManage || record.status !== 'open',
        onClick: async () => {
          if (
            !(await confirmDangerAsync({
              title: `确认作废账单 ${record.invoiceNo}？`,
              content: '作废后该账单无法支付，关联的待生效套餐变更会被取消。',
              okText: '确认作废',
            }))
          )
            return;
          await voidMutation.mutateAsync({ params: { id: record.id }, body: {} });
          Toast.success('账单已作废');
        },
      },
    ],
    width: 200,
    desktopInlineKeys: ['offline-paid', 'void'],
  });

  const columns: ColumnProps<BillingInvoice>[] = [
    { title: '账单号', dataIndex: 'invoiceNo', width: 210, render: renderEllipsis },
    { title: '租户', dataIndex: 'tenantName', width: 160, render: renderEllipsis },
    {
      title: '类型',
      dataIndex: 'kind',
      width: 130,
      render: (value: BillingInvoiceKind) => BILLING_INVOICE_KIND_LABELS[value] ?? value,
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 100,
      render: (value: BillingInvoiceStatus) => (
        <Tag color={STATUS_COLORS[value] ?? 'grey'}>{BILLING_INVOICE_STATUS_LABELS[value] ?? value}</Tag>
      ),
    },
    {
      title: '总额',
      dataIndex: 'totalAmount',
      width: 120,
      align: 'right',
      render: (value: number) => formatAmount(value),
    },
    {
      title: '待付',
      dataIndex: 'amountDue',
      width: 120,
      align: 'right',
      render: (value: number) => formatAmount(value),
    },
    {
      title: '账期',
      dataIndex: 'periodStart',
      width: 210,
      render: (_v, record) => (
        <div>
          <div>{record.periodStart ?? '—'}</div>
          <div>{record.periodEnd ?? '—'}</div>
        </div>
      ),
    },
    {
      title: '支付时间',
      dataIndex: 'paidAt',
      width: 170,
      render: (value: string | null | undefined) => value ?? '—',
    },
    operationColumn,
  ];

  return (
    <div className="page-container">
      <ListSearchToolbar
        page={page}
        filters={['keyword', 'status', 'kind']}
        filterTitle="账单筛选"
        actionTitle="账单操作"
      />
      <ConfigurableTable<BillingInvoice> columns={columns} {...tableProps} />
    </div>
  );
}
