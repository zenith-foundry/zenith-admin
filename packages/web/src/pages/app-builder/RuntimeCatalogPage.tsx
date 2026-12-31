import { useNavigate } from '@tanstack/react-router';
import { Banner, Empty, Tag } from '@douyinfe/semi-ui';
import type { ColumnProps } from '@douyinfe/semi-ui/lib/es/table';
import ConfigurableTable from '@/components/ConfigurableTable';
import { createOperationColumn } from '@/components/ResponsiveTableActions';
import { useAppBuilderRuntimeApps } from '@/hooks/queries/app-builder';
import type { AppBuilderRuntimeApp } from '@zenith/shared/app-builder';
import './app-builder.css';

/** 仅运行权限用户的已发布应用目录：只展示匹配当前 actor 策略的应用。 */
export default function AppBuilderRuntimeCatalogPage() {
  const navigate = useNavigate();
  const query = useAppBuilderRuntimeApps();
  const apps = query.data ?? [];

  const columns: ColumnProps<AppBuilderRuntimeApp>[] = [
    { title: '应用名称', dataIndex: 'name', minWidth: 220 },
    { title: '应用键', dataIndex: 'key', width: 180 },
    {
      title: '运行版本',
      dataIndex: 'version',
      width: 110,
      render: (value: number) => <Tag color="blue">v{value}</Tag>,
    },
    createOperationColumn<AppBuilderRuntimeApp>({
      width: 100,
      actions: (record) => [
        {
          key: 'enter',
          label: '进入',
          onClick: () => {
            void navigate({
              to: '/app-builder/$appId/runtime',
              params: { appId: String(record.id) },
            });
          },
        },
      ],
    }),
  ];

  return (
    <div className="page-container app-builder-page">
      {query.isError && apps.length > 0 && (
        <Banner type="danger" description="应用目录刷新失败，请稍后重试" closeIcon={null} />
      )}
      <ConfigurableTable<AppBuilderRuntimeApp>
        columns={columns}
        dataSource={apps}
        rowKey="id"
        loading={query.isLoading}
        onRefresh={() => void query.refetch()}
        refreshLoading={query.isFetching}
        pagination={false}
        empty={
          <Empty description={query.isError ? '应用目录加载失败，请刷新重试' : '当前账号没有可运行的已发布应用'} />
        }
      />
    </div>
  );
}
