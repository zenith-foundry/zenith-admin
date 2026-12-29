import { useState } from 'react';
import { Button, Col, Empty, Input, Row, Spin, Table, Tag, Toast, Typography } from '@douyinfe/semi-ui';
import type { ColumnProps } from '@douyinfe/semi-ui/lib/es/table';
import type {
  MiniprogramStatsPageItem,
  MiniprogramStatsRetentionItem,
  MiniprogramStatsSummaryItem,
} from '@zenith/shared/miniprogram';
import { usePermission } from '@/hooks/usePermission';
import { useMiniprogramStatsLatest, useSyncMiniprogramStats } from '@/hooks/queries/miniprogram-stats';
import { useMiniprogramAccounts } from './useMiniprogramAccounts';
import { MiniprogramAccountRequiredBanner } from './MiniprogramAccountRequiredBanner';
import { MiniprogramAccountSwitcher } from './MiniprogramAccountSwitcher';

function toDateString(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

const summaryColumns: ColumnProps<MiniprogramStatsSummaryItem>[] = [
  { title: '日期', dataIndex: 'refDate', width: 120 },
  { title: '累计访问人数', dataIndex: 'visitTotal', width: 120 },
  { title: '分享人数', dataIndex: 'shareUser', width: 100 },
  { title: '图片分享人数', dataIndex: 'imageUser', width: 120 },
  { title: '文章分享人数', dataIndex: 'articleUser', width: 120 },
];

const retentionColumns: ColumnProps<MiniprogramStatsRetentionItem>[] = [
  { title: '留存间隔', dataIndex: 'key', width: 120, render: (v: string) => `次日/第${v}天` },
  {
    title: '留存率',
    dataIndex: 'value',
    width: 120,
    render: (v: number) => `${(v * 100).toFixed(2)}%`,
  },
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
  const { hasPermission: can } = usePermission();
  const { accounts, currentId, setCurrentId, loading: accountsLoading } = useMiniprogramAccounts();
  const [startDate, setStartDate] = useState(() => toDateString(new Date(Date.now() - 6 * 24 * 60 * 60 * 1000)));
  const [endDate, setEndDate] = useState(() => toDateString(new Date()));

  const latestQuery = useMiniprogramStatsLatest(currentId, !!currentId);
  const syncMutation = useSyncMiniprogramStats();
  const snapshot = latestQuery.data?.snapshot ?? null;

  const handleSync = async () => {
    if (!currentId) return;
    if (!/^\d{8}$/.test(startDate) || !/^\d{8}$/.test(endDate)) {
      Toast.warning('日期格式应为 YYYYMMDD');
      return;
    }
    if (startDate > endDate) {
      Toast.warning('开始日期不能晚于结束日期');
      return;
    }
    const data = await syncMutation.mutateAsync({
      body: { accountId: currentId, startDate, endDate },
    });
    Toast.success(`同步完成：访问趋势 ${data.summary.length} 天，页面数据 ${data.pages.length} 条`);
  };

  return (
    <div className="page-container">
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
        <MiniprogramAccountSwitcher
          accounts={accounts}
          value={currentId}
          onChange={setCurrentId}
          loading={accountsLoading}
        />
        <Input value={startDate} onChange={setStartDate} style={{ width: 150 }} prefix="开始" placeholder="YYYYMMDD" />
        <Input value={endDate} onChange={setEndDate} style={{ width: 150 }} prefix="结束" placeholder="YYYYMMDD" />
        {can('miniprogram:stats:sync') ? (
          <Button
            theme="solid"
            loading={syncMutation.isPending}
            disabled={!currentId}
            onClick={() => void handleSync()}
          >
            同步统计
          </Button>
        ) : null}
      </div>

      <MiniprogramAccountRequiredBanner loading={accountsLoading} accountCount={accounts.length} />

      <Spin spinning={latestQuery.isLoading && !!currentId}>
        {!currentId ? (
          <Empty description="请选择小程序账号" />
        ) : !snapshot ? (
          <Empty description="暂无统计快照，选择日期范围后点击「同步统计」" />
        ) : (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
              <Typography.Title heading={6} style={{ margin: 0 }}>
                数据范围：{snapshot.startDate} ~ {snapshot.endDate}
              </Typography.Title>
              <Tag color="blue" type="light">
                抓取时间 {snapshot.fetchedAt}
              </Tag>
            </div>

            <Typography.Title heading={6}>访问趋势</Typography.Title>
            <Table
              columns={summaryColumns}
              dataSource={snapshot.summary}
              rowKey="refDate"
              pagination={false}
              size="small"
              empty={<Empty description="暂无访问趋势数据" />}
              style={{ marginBottom: 24 }}
            />

            <Row gutter={16} style={{ marginBottom: 24 }}>
              <Col span={12}>
                <Typography.Title heading={6}>新用户留存</Typography.Title>
                <Table
                  columns={retentionColumns}
                  dataSource={snapshot.retention.newUser}
                  rowKey="key"
                  pagination={false}
                  size="small"
                  empty={<Empty description="暂无新用户留存数据" />}
                />
              </Col>
              <Col span={12}>
                <Typography.Title heading={6}>活跃用户留存</Typography.Title>
                <Table
                  columns={retentionColumns}
                  dataSource={snapshot.retention.activeUser}
                  rowKey="key"
                  pagination={false}
                  size="small"
                  empty={<Empty description="暂无活跃用户留存数据" />}
                />
              </Col>
            </Row>

            <Typography.Title heading={6}>页面访问</Typography.Title>
            <Table
              columns={pageColumns}
              dataSource={snapshot.pages}
              rowKey="pagePath"
              pagination={false}
              size="small"
              empty={<Empty description="暂无页面访问数据" />}
            />
          </>
        )}
      </Spin>
    </div>
  );
}
