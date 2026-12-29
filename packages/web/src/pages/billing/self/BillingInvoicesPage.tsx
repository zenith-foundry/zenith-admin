import { Modal, Tag, Toast } from '@douyinfe/semi-ui';
import type { ColumnProps } from '@douyinfe/semi-ui/lib/es/table';
import {
  BILLING_INVOICE_KIND_LABELS,
  BILLING_INVOICE_STATUS_LABELS,
  type BillingInvoice,
  type BillingInvoiceKind,
  type BillingInvoiceStatus,
} from '@zenith/shared/billing';
import ConfigurableTable from '@/components/ConfigurableTable';
import { createOperationColumn } from '@/components/ResponsiveTableActions';
import TenantViewRequired from '@/components/TenantViewRequired';
import { useAuth } from '@/hooks/useAuth';
import { useIsPlatformAdmin } from '@/hooks/useIsPlatformAdmin';
import { usePermission } from '@/hooks/usePermission';
import { usePagination } from '@/hooks/usePagination';
import { useBillingSelfInvoices, useBillingSelfPayInvoice } from '@/hooks/queries/billing';
import { dateTimeColumn, renderEllipsis } from '@/utils/table-columns';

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

export default function BillingSelfInvoicesPage() {
  const isPlatformAdmin = useIsPlatformAdmin();
  const { user } = useAuth();
  if (isPlatformAdmin && user?.viewingTenantId == null) return <TenantViewRequired />;
  return <BillingSelfInvoicesContent />;
}

function BillingSelfInvoicesContent() {
  const { hasPermission } = usePermission();
  const { page, pageSize, buildPagination } = usePagination({ urlKey: 'list' });
  const invoicesQuery = useBillingSelfInvoices({ page, pageSize });
  const payMutation = useBillingSelfPayInvoice();
  const canManage = hasPermission('billing:self:manage');

  const operationColumn = createOperationColumn<BillingInvoice>({
    width: 100,
    desktopInlineKeys: ['pay'],
    actions: (record) => [
      {
        key: 'pay',
        label: '支付',
        hidden: record.status !== 'open' || !canManage,
        loading: payMutation.isPending && payMutation.variables?.params.id === record.id,
        onClick: async () => {
          const result = await payMutation.mutateAsync({
            params: { id: record.id },
            body: { payMethod: 'wechat_native' },
          });
          Toast.success('支付单已创建');
          Modal.info({
            title: '支付单已创建',
            width: 460,
            okText: '知道了',
            content: (
              <div style={{ lineHeight: 2 }}>
                <div>
                  支付单号：<strong>{result.orderNo}</strong>
                </div>
                <div>
                  应收支付单：<strong>{result.paymentNo}</strong>
                </div>
                <div style={{ color: 'var(--semi-color-text-2)' }}>
                  请使用返回的支付参数完成支付；本地沙箱可在平台「支付中心 →
                  支付订单」执行模拟支付，支付成功后账单会自动核销。
                </div>
              </div>
            ),
          });
        },
      },
    ],
  });

  const columns: ColumnProps<BillingInvoice>[] = [
    { title: '账单号', dataIndex: 'invoiceNo', minWidth: 210, render: renderEllipsis },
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
    dateTimeColumn('账期开始', 'periodStart'),
    dateTimeColumn('账期结束', 'periodEnd'),
    dateTimeColumn('支付时间', 'paidAt'),
    operationColumn,
  ];

  return (
    <div className="page-container">
      <ConfigurableTable<BillingInvoice>
        columns={columns}
        dataSource={invoicesQuery.data?.list ?? []}
        loading={invoicesQuery.isFetching}
        rowKey="id"
        pagination={buildPagination(invoicesQuery.data?.total ?? 0)}
      />
    </div>
  );
}
