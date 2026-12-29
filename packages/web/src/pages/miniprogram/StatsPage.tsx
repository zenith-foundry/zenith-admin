import { useState } from 'react';
import dayjs from 'dayjs';
import { Button, Card, Empty, Toast } from '@douyinfe/semi-ui';
import type { ColumnProps } from '@douyinfe/semi-ui/lib/es/table';
import type {
  MiniprogramStatsPageItem,
  MiniprogramStatsRetentionItem,
  MiniprogramStatsSummaryItem,
} from '@zenith/shared/miniprogram';
import ConfigurableTable from '@/components/ConfigurableTable';
import DateTimeText from '@/components/DateTimeText';
import PageLoading from '@/components/PageLoading';
import { SearchToolbar } from '@/components/SearchToolbar';
import { DateRangeFilter } from '@/components/search-filters';
import { dateColumn } from '@/utils/table-columns';
import { formatDateRangeValuesForApi } from '@/utils/date';
import { usePermission } from '@/hooks/usePermission';
import { useMiniprogramStatsLatest, useSyncMiniprogramStats } from '@/hooks/queries/miniprogram-stats';
import { useMiniprogramAccounts } from './useMiniprogramAccounts';
import { MiniprogramAccountRequiredBanner } from './MiniprogramAccountRequiredBanner';
import { MiniprogramAccountSwitcher } from './MiniprogramAccountSwitcher';
import '@/components/charts/stat-card.css';

const summaryColumns: ColumnProps<MiniprogramStatsSummaryItem>[] = [
  dateColumn('日期', 'refDate'),
  { title: '累计访问人数', dataIndex: 'visitTotal', minWidth: 135 },
  { title: '分享人数', dataIndex: 'shareUser', width: 100 },
  { title: '图片分享人数', dataIndex: 'imageUser', width: 120 },
  { title: '文章分享人数', dataIndex: 'articleUser', width: 120 },
];

const retentionColumns: ColumnProps<MiniprogramStatsRetentionItem>[] = [
  { title: '留存间隔', dataIndex: 'key', minWidth: 120, render: (v: string) => `第 ${v} 天` },
  { title: '留存率', dataIndex: 'value', width: 120, render: (v: number) => `${(v * 100).toFixed(2)}%` },
];

const pageColumns: ColumnProps<MiniprogramStatsPageItem>[] = [
  { title: '页面路径', dataIndex: 'pagePath', minWidth: 200 },
  { title: 'PV', dataIndex: 'pv', width: 100 },
  { title: 'UV', dataIndex: 'uv', width: 100 },
  { title: '平均停留(秒)', dataIndex: 'stayTime', width: 120 },
  { title: '分享 PV', dataIndex: 'sharePv', width: 100 },
  { title: '分享 UV', dataIndex: 'shareUv', width: 100 },
];

export default function StatsPage() {
  const { hasPermission } = usePermission();
  const { accounts, currentId, setCurrentId, loading: accountsLoading } = useMiniprogramAccounts();
  const [range, setRange] = useState<[Date, Date] | null>(() => {
    const yesterday = dayjs().subtract(1, 'day');
    return [yesterday.subtract(6, 'day').toDate(), yesterday.toDate()];
  });
  const latestQuery = useMiniprogramStatsLatest(currentId);
  const syncMutation = useSyncMiniprogramStats();
  const snapshot = latestQuery.data?.snapshot;
  const summaryRows = snapshot?.summary.map((item, index) => ({ ...item, rowId: `${snapshot.id}:${index}` })) ?? [];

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

  const tableProps = {
    bordered: true,
    size: 'small' as const,
    pagination: false as const,
    onRefresh: () => void latestQuery.refetch(),
    refreshLoading: latestQuery.isFetching,
  };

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
          <Card
            title={`数据范围 ${snapshot.startDate} 至 ${snapshot.endDate}`}
            headerExtraContent={<DateTimeText value={snapshot.fetchedAt} />}
          >
            <ConfigurableTable {...tableProps} columns={summaryColumns} dataSource={summaryRows} rowKey="rowId" />
          </Card>
          <div className="chart-grid">
            <Card title="新用户留存">
              <ConfigurableTable
                {...tableProps}
                columns={retentionColumns}
                dataSource={snapshot.retention.newUser}
                rowKey="key"
              />
            </Card>
            <Card title="活跃用户留存">
              <ConfigurableTable
                {...tableProps}
                columns={retentionColumns}
                dataSource={snapshot.retention.activeUser}
                rowKey="key"
              />
            </Card>
          </div>
          <Card title="页面访问">
            <ConfigurableTable {...tableProps} columns={pageColumns} dataSource={snapshot.pages} rowKey="pagePath" />
          </Card>
        </>
      )}
    </div>
  );
}
