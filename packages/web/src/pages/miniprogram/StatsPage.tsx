import { useMemo, useState } from 'react';
import dayjs from 'dayjs';
import { Button, Card, Empty, Toast } from '@douyinfe/semi-ui';
import { Activity, Eye, Share2, UserPlus } from 'lucide-react';
import {
  AreaChart,
  BarChart,
  EmptyChart,
  StatCard,
  StatGrid,
  chartOptions,
  makeAreaSpec,
  makeBarSpec,
  useChartPalette,
} from '@/components/charts';
import DateTimeText from '@/components/DateTimeText';
import PageLoading from '@/components/PageLoading';
import { SearchToolbar } from '@/components/SearchToolbar';
import { DateRangeFilter } from '@/components/search-filters';
import { formatDateRangeValuesForApi, shortDate } from '@/utils/date';
import { usePermission } from '@/hooks/usePermission';
import { useMiniprogramStatsLatest, useSyncMiniprogramStats } from '@/hooks/queries/miniprogram-stats';
import { useMiniprogramAccounts } from './useMiniprogramAccounts';
import { MiniprogramAccountRequiredBanner } from './MiniprogramAccountRequiredBanner';
import { MiniprogramAccountSwitcher } from './MiniprogramAccountSwitcher';
import '@/components/charts/stat-card.css';

function formatRefDateLabel(refDate: string): string {
  if (/^\d{8}$/.test(refDate)) return `${refDate.slice(4, 6)}-${refDate.slice(6, 8)}`;
  return shortDate(refDate);
}

export default function StatsPage() {
  const { hasPermission } = usePermission();
  const palette = useChartPalette();
  const { accounts, currentId, setCurrentId, loading: accountsLoading } = useMiniprogramAccounts();
  const [range, setRange] = useState<[Date, Date] | null>(() => {
    const yesterday = dayjs().subtract(1, 'day');
    return [yesterday.subtract(6, 'day').toDate(), yesterday.toDate()];
  });
  const latestQuery = useMiniprogramStatsLatest(currentId);
  const syncMutation = useSyncMiniprogramStats();
  const snapshot = latestQuery.data?.snapshot;

  const trendRows = useMemo(() => {
    const rows = snapshot?.summary ?? [];
    return [...rows]
      .sort((a, b) => a.refDate.localeCompare(b.refDate))
      .map((row) => ({ ...row, dateLabel: formatRefDateLabel(row.refDate) }));
  }, [snapshot]);

  const retentionRows = useMemo(() => {
    const map = new Map<string, { key: string; label: string; newUser: number; activeUser: number }>();
    const ensure = (key: string) => {
      let row = map.get(key);
      if (!row) {
        row = { key, label: `第 ${key} 天`, newUser: 0, activeUser: 0 };
        map.set(key, row);
      }
      return row;
    };
    for (const item of snapshot?.retention.newUser ?? []) {
      ensure(item.key).newUser = Number((item.value * 100).toFixed(2));
    }
    for (const item of snapshot?.retention.activeUser ?? []) {
      ensure(item.key).activeUser = Number((item.value * 100).toFixed(2));
    }
    return [...map.values()].sort((a, b) => {
      const left = Number(a.key);
      const right = Number(b.key);
      if (Number.isFinite(left) && Number.isFinite(right)) return left - right;
      return a.key.localeCompare(b.key);
    });
  }, [snapshot]);

  const pageRows = useMemo(
    () =>
      [...(snapshot?.pages ?? [])]
        .sort((a, b) => b.pv - a.pv)
        .slice(0, 8)
        .map((row) => ({ ...row, pageLabel: row.pagePath || '未知页面' })),
    [snapshot],
  );

  const trendSpec = useMemo(
    () =>
      makeAreaSpec({
        data: trendRows,
        xField: 'dateLabel',
        series: [
          { field: 'visitTotal', name: '累计访问人数' },
          { field: 'shareUser', name: '分享人数' },
          { field: 'imageUser', name: '图片分享人数' },
          { field: 'articleUser', name: '文章分享人数' },
        ],
        palette,
        fillOpacity: 0.14,
        tooltip: {
          title: (value) => `日期：${value}`,
          value: (value) => `${value} 人`,
        },
      }),
    [palette, trendRows],
  );

  const retentionSpec = useMemo(
    () =>
      makeBarSpec({
        data: retentionRows,
        xField: 'label',
        series: [
          { field: 'newUser', name: '新用户留存', color: palette.primary },
          { field: 'activeUser', name: '活跃用户留存', color: palette.active },
        ],
        palette,
        barMaxWidth: 24,
        axis: { yLabel: (value) => `${value}%` },
        tooltip: { value: (value) => `${value.toFixed(2)}%` },
      }),
    [palette, retentionRows],
  );

  const pageSpec = useMemo(
    () =>
      makeBarSpec({
        data: pageRows,
        xField: 'pageLabel',
        series: [
          { field: 'pv', name: 'PV', color: palette.primary },
          { field: 'uv', name: 'UV', color: palette.active },
        ],
        palette,
        horizontal: true,
        barMaxWidth: 14,
        barMinHeight: 3,
        cornerRadius: 4,
        categoryAxisWidth: 170,
        tooltip: { value: (value) => `${value} 次` },
      }),
    [palette, pageRows],
  );

  const sync = () => {
    if (!currentId || !range) return;
    const [startDate, endDate] = formatDateRangeValuesForApi(range);
    syncMutation.mutate(
      { body: { accountId: currentId, startDate, endDate } },
      {
        onSuccess: (data) =>
          Toast.success(`同步完成：访问趋势 ${data.summary.length} 天，页面数据 ${data.pages.length} 条`),
      },
    );
  };

  const latestSummary = trendRows.length > 0 ? trendRows[trendRows.length - 1] : null;
  const retentionValue = (series: 'newUser' | 'activeUser', key: string) => {
    const item = snapshot?.retention[series].find((row) => row.key === key);
    return item ? `${(item.value * 100).toFixed(1)}%` : '—';
  };
  const pageChartHeight = Math.min(440, Math.max(260, pageRows.length * 40 + 80));

  return (
    <div className="page-container zx-flat-panels">
      <SearchToolbar
        primary={
          <MiniprogramAccountSwitcher
            accounts={accounts}
            value={currentId}
            onChange={setCurrentId}
            loading={accountsLoading}
          />
        }
        filters={<DateRangeFilter type="dateRange" value={range} onChange={setRange} />}
        actions={
          hasPermission('miniprogram:stats:sync') && (
            <Button loading={syncMutation.isPending} disabled={!currentId || !range} onClick={sync}>
              同步统计
            </Button>
          )
        }
      />
      <MiniprogramAccountRequiredBanner loading={accountsLoading} accountCount={accounts.length} />
      {currentId && latestQuery.isPending && <PageLoading inline />}
      {currentId && latestQuery.isError && (
        <Empty description="统计快照加载失败">
          <Button onClick={() => void latestQuery.refetch()}>重试</Button>
        </Empty>
      )}
      {currentId && latestQuery.isSuccess && !snapshot && <Empty description="暂无统计快照" />}
      {snapshot && (
        <>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              gap: 8,
              marginBottom: 12,
              color: 'var(--semi-color-text-2)',
              fontSize: 13,
            }}
          >
            <span>
              数据范围：{snapshot.startDate} ~ {snapshot.endDate}
            </span>
            <span>
              抓取时间：
              <DateTimeText value={snapshot.fetchedAt} />
            </span>
          </div>
          <StatGrid>
            <StatCard title="最新单日访问人数" value={latestSummary?.visitTotal ?? 0} icon={<Eye size={16} />} />
            <StatCard title="最新单日分享人数" value={latestSummary?.shareUser ?? 0} icon={<Share2 size={16} />} />
            <StatCard title="次日新用户留存" value={retentionValue('newUser', '1')} icon={<UserPlus size={16} />} />
            <StatCard
              title="次日活跃用户留存"
              value={retentionValue('activeUser', '1')}
              icon={<Activity size={16} />}
            />
          </StatGrid>
          <div style={{ marginTop: 16 }}>
            <Card title="访问趋势">
              {trendRows.length === 0 ? (
                <EmptyChart height={280} text="暂无访问趋势数据" />
              ) : (
                <AreaChart {...trendSpec} options={chartOptions} height={280} />
              )}
            </Card>
          </div>
          <div className="chart-grid" style={{ marginTop: 16 }}>
            <Card title="用户留存">
              {retentionRows.length === 0 ? (
                <EmptyChart height={280} text="暂无留存数据" />
              ) : (
                <BarChart {...retentionSpec} options={chartOptions} height={280} />
              )}
            </Card>
            <Card title="页面访问 Top 8">
              {pageRows.length === 0 ? (
                <EmptyChart height={pageChartHeight} text="暂无页面访问数据" />
              ) : (
                <BarChart {...pageSpec} options={chartOptions} height={pageChartHeight} />
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
