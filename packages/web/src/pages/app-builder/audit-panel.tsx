import { Empty, Typography } from '@douyinfe/semi-ui';
import type { ColumnProps } from '@douyinfe/semi-ui/lib/es/table';
import ConfigurableTable from '@/components/ConfigurableTable';
import { usePagination } from '@/hooks/usePagination';
import { useAppBuilderAudit } from '@/hooks/queries/app-builder';
import { listTableProps } from '@/utils/list-table-props';
import { dateTimeColumn } from '@/utils/table-columns';
import type { AppBuilderAudit } from '@zenith/shared/app-builder';

export default function AuditPanel({ appId }: Readonly<{ appId: number }>) {
  const { page, pageSize, buildPagination } = usePagination({ pageSize: 10 });
  const query = useAppBuilderAudit(appId, { page, pageSize });

  const columns: ColumnProps<AppBuilderAudit>[] = [
    { title: '序号', dataIndex: 'id', width: 90 },
    { title: '事件', dataIndex: 'event', minWidth: 220 },
    {
      title: '模型',
      dataIndex: 'model',
      width: 130,
      render: (value: string | null) => value || '—',
    },
    {
      title: '记录 ID',
      dataIndex: 'recordId',
      width: 100,
      render: (value: number | null) => (value == null ? '—' : `#${value}`),
    },
    {
      title: '操作人',
      dataIndex: 'actorId',
      width: 100,
      render: (value: number | null) => (value == null ? '—' : `#${value}`),
    },
    dateTimeColumn<AppBuilderAudit>('发生时间', 'createdAt'),
  ];

  return (
    <div className="app-builder-model-section">
      <Typography.Text type="tertiary" size="small">
        应用设计、发布与业务记录操作都会记录在审计列表中。
      </Typography.Text>
      <ConfigurableTable<AppBuilderAudit>
        columns={columns}
        {...listTableProps(query, { pagination: buildPagination })}
        empty={<Empty description="暂无审计记录" />}
      />
    </div>
  );
}
