import { Button, Descriptions, Divider, Empty, Tag, Typography } from '@douyinfe/semi-ui';
import type { Tenant } from '@zenith/shared/identity';
import { BILLING_SUBSCRIPTION_STATUS_LABELS, type BillingSubscriptionStatus } from '@zenith/shared/billing';
import AppSideSheet from '@/components/AppSideSheet';
import PageLoading from '@/components/PageLoading';
import { MetricMeter } from '@/components/data-viz/MetricMeter';
import { StatCard, StatGrid } from '@/components/charts/StatCard';
import { useTenantStats } from '@/hooks/queries/tenants';
import './tenant-overview-sheet.css';

interface TenantOverviewSheetProps {
  readonly tenant: Tenant | null;
  readonly visible: boolean;
  readonly onClose: () => void;
}

/** 租户概览抽屉：用户席位 + 资源统计 + 订阅信息 */
export default function TenantOverviewSheet({ tenant, visible, onClose }: TenantOverviewSheetProps) {
  const statsQuery = useTenantStats(tenant?.id, visible);
  const stats = statsQuery.data ?? null;
  const userLimit = stats?.seatLimit ?? null;
  const userPercent =
    stats && userLimit && userLimit > 0 ? Math.min(100, Math.round((stats.userCount / userLimit) * 100)) : 0;
  const meterTone = userPercent >= 100 ? 'danger' : userPercent >= 80 ? 'warning' : 'primary';
  const subscriptionLabel = stats?.subscriptionStatus
    ? (BILLING_SUBSCRIPTION_STATUS_LABELS[stats.subscriptionStatus as BillingSubscriptionStatus] ??
      stats.subscriptionStatus)
    : '未订阅';

  return (
    <AppSideSheet title={`租户概览 · ${tenant?.name ?? ''}`} visible={visible} onCancel={onClose} width={460}>
      {statsQuery.isFetching && !stats ? (
        <PageLoading inline />
      ) : stats ? (
        <div className="tenant-overview">
          <section className="tenant-overview__usage" aria-label="用户席位">
            <div className="tenant-overview__usage-head">
              <span className="tenant-overview__section-title">用户席位</span>
              {userLimit != null && (
                <span className={`tenant-overview__usage-percent tenant-overview__usage-percent--${meterTone}`}>
                  {userPercent}%
                </span>
              )}
            </div>
            <div className="tenant-overview__usage-count">
              <span className="tenant-overview__usage-used">{stats.userCount}</span>
              <span className="tenant-overview__usage-limit"> / {userLimit ?? '不限'}</span>
            </div>
            {userLimit != null && (
              <MetricMeter
                value={userPercent}
                label="用户席位"
                valueText={`${stats.userCount} / ${userLimit}（${userPercent}%）`}
                tone={meterTone}
                height={8}
              />
            )}
            <div className="tenant-overview__usage-meta">
              <span>已使用 {stats.userCount} 个</span>
              <span>
                {userLimit == null ? '当前订阅未限制用户席位' : `剩余 ${Math.max(0, userLimit - stats.userCount)} 个`}
              </span>
            </div>
          </section>

          <Divider margin={0} />

          <section className="tenant-overview__statistics" aria-label="租户资源统计">
            <div className="tenant-overview__section-title">资源统计</div>
            <StatGrid minItemWidth={160} gap={12} className="tenant-overview__stats">
              <StatCard title="部门数" value={stats.departmentCount} />
              <StatCard title="角色数" value={stats.roleCount} />
              <StatCard title="岗位数" value={stats.positionCount} />
              <StatCard title="套餐功能数" value={stats.featureCount} />
            </StatGrid>
          </section>

          <Divider margin={0} />

          <section className="tenant-overview__info" aria-label="租户信息">
            <div className="tenant-overview__section-title">租户信息</div>
            <Descriptions
              align="left"
              size="small"
              data={[
                {
                  key: '状态',
                  value: (
                    // oxlint-disable-next-line eslint-js/no-restricted-syntax -- 租户状态标签为启用 / 停用语义，非通用字典枚举
                    <Tag color={stats.status === 'enabled' ? 'green' : 'grey'}>
                      {stats.status === 'enabled' ? '启用' : '停用'}
                    </Tag>
                  ),
                },
                { key: '租户编码', value: <Typography.Text code>{stats.code}</Typography.Text> },
                { key: '当前套餐', value: stats.planName ?? '未订阅' },
                {
                  key: '订阅状态',
                  value: (
                    <Tag color={stats.subscriptionStatus === 'suspended' ? 'red' : 'blue'}>{subscriptionLabel}</Tag>
                  ),
                },
                { key: '周期结束', value: stats.currentPeriodEnd ?? '—' },
              ]}
            />
          </section>
        </div>
      ) : statsQuery.isError ? (
        <Empty description="租户概览加载失败">
          <Button onClick={() => void statsQuery.refetch()}>重试</Button>
        </Empty>
      ) : null}
    </AppSideSheet>
  );
}
