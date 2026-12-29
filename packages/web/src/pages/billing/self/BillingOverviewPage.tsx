import type { CSSProperties } from 'react';
import { Button, Card, Descriptions, Empty, Space, Tag, Toast, Typography } from '@douyinfe/semi-ui';
import { useRouter } from '@tanstack/react-router';
import {
  BILLING_INTERVAL_LABELS,
  BILLING_SUBSCRIPTION_STATUS_LABELS,
  type BillingSubscriptionStatus,
} from '@zenith/shared/billing';
import { LICENSE_FEATURE_LABELS, type LicenseFeatureKey } from '@zenith/shared/licensing';
import DateTimeText from '@/components/DateTimeText';
import { emptyIllustration } from '@/components/EmptyIllustration';
import PageLoading from '@/components/PageLoading';
import TenantViewRequired from '@/components/TenantViewRequired';
import { useAuth } from '@/hooks/useAuth';
import { useIsPlatformAdmin } from '@/hooks/useIsPlatformAdmin';
import { usePermission } from '@/hooks/usePermission';
import { useBillingSelfCancel, useBillingSelfOverview, useBillingSelfResume } from '@/hooks/queries/billing';
import { confirmDangerAsync } from '@/utils/confirm';

const STATUS_COLORS: Record<BillingSubscriptionStatus, 'green' | 'blue' | 'orange' | 'red' | 'grey'> = {
  trialing: 'blue',
  active: 'green',
  past_due: 'orange',
  suspended: 'red',
  expired: 'grey',
  canceled: 'grey',
};

export default function BillingOverviewPage() {
  const isPlatformAdmin = useIsPlatformAdmin();
  const { user } = useAuth();
  if (isPlatformAdmin && user?.viewingTenantId == null) return <TenantViewRequired />;
  return <BillingOverviewContent />;
}

function BillingOverviewContent() {
  const router = useRouter();
  const { hasPermission } = usePermission();
  const overviewQuery = useBillingSelfOverview();
  const cancelMutation = useBillingSelfCancel();
  const resumeMutation = useBillingSelfResume();
  const overview = overviewQuery.data;

  if (overviewQuery.isLoading) return <PageLoading />;
  if (!overview?.subscription) {
    return (
      <div className="page-container">
        <Empty {...emptyIllustration('NoContent', 120)} description="当前租户尚未订阅套餐">
          <Button onClick={() => void router.navigate({ href: '/billing/plans' })}>选择套餐</Button>
        </Empty>
      </div>
    );
  }

  const sub = overview.subscription;
  const status = sub.status;
  const canManage = hasPermission('billing:self:manage');

  return (
    <div className="page-container zx-flat-panels">
      <Space vertical align="start" style={{ width: '100%' }} spacing={16}>
        <Card title="当前订阅" style={{ width: '100%' }}>
          <Descriptions
            align="left"
            column={2}
            style={{ '--description-label-width': '120px' } as CSSProperties}
            data={[
              {
                key: '订阅状态',
                value: (
                  <Tag color={STATUS_COLORS[status] ?? 'grey'}>
                    {BILLING_SUBSCRIPTION_STATUS_LABELS[status] ?? status}
                  </Tag>
                ),
              },
              { key: '当前套餐', value: `${sub.planName ?? '—'}（${sub.planCode ?? '—'}）` },
              { key: '计费周期', value: BILLING_INTERVAL_LABELS[sub.interval] ?? sub.interval },
              { key: '席位数', value: sub.seats },
              { key: '当前周期开始', value: <DateTimeText value={sub.currentPeriodStart} mode="absolute" /> },
              { key: '当前周期结束', value: <DateTimeText value={sub.currentPeriodEnd} mode="absolute" /> },
              { key: '试用结束', value: <DateTimeText value={sub.trialEndsAt} mode="absolute" /> },
              {
                key: '续费设置',
                value: sub.cancelAtPeriodEnd ? <Tag color="orange">到期不续费</Tag> : <Tag>自动续费</Tag>,
              },
              ...(status === 'suspended' || status === 'expired' || status === 'canceled'
                ? [{ key: '提示', value: '当前订阅已停服/到期，仅保留认证与计费入口，请支付账单或联系平台管理员。' }]
                : []),
            ]}
          />
          <Space style={{ marginTop: 16 }}>
            <Button theme="solid" onClick={() => void router.navigate({ href: '/billing/plans' })}>
              套餐变更
            </Button>
            <Button onClick={() => void router.navigate({ href: '/billing/invoices' })}>我的账单</Button>
            {canManage && !sub.cancelAtPeriodEnd && sub.status !== 'canceled' && (
              <Button
                type="danger"
                onClick={async () => {
                  if (
                    !(await confirmDangerAsync({
                      title: '确认取消自动续费？',
                      content: '当前周期结束前仍可使用，到期后订阅将变为已到期。',
                      okText: '确认取消续费',
                    }))
                  )
                    return;
                  await cancelMutation.mutateAsync({ body: {} });
                  Toast.success('已设置到期不续费');
                }}
              >
                取消续费
              </Button>
            )}
            {canManage && sub.cancelAtPeriodEnd && (
              <Button
                onClick={async () => {
                  await resumeMutation.mutateAsync({});
                  Toast.success('已恢复自动续费');
                }}
              >
                恢复自动续费
              </Button>
            )}
          </Space>
        </Card>

        <Card title="席位用量" style={{ width: '100%' }}>
          <Typography.Text>
            已使用 {overview.usage?.seats.used ?? 0} / {overview.usage?.seats.limit ?? '不限'} 个席位
          </Typography.Text>
        </Card>

        <Card title="已授权功能" style={{ width: '100%' }}>
          {overview.features.length === 0 ? (
            <Typography.Text type="tertiary">暂无可用功能</Typography.Text>
          ) : (
            <Space wrap>
              {overview.features.map((feature) => (
                <Tag key={feature}>{LICENSE_FEATURE_LABELS[feature as LicenseFeatureKey] ?? feature}</Tag>
              ))}
            </Space>
          )}
        </Card>
      </Space>
    </div>
  );
}
