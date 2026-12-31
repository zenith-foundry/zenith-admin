import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Banner, Empty } from '@douyinfe/semi-ui';
import type { ColumnProps } from '@douyinfe/semi-ui/lib/es/table';
import type { AppBuilderApp } from '@zenith/shared/app-builder';
import { ASYNC_TASK_ACTIVE_STATUSES, type AsyncTask } from '@zenith/shared/tasks';
import ConfigurableTable from '@/components/ConfigurableTable';
import AsyncTaskProgress from '@/components/AsyncTaskProgress';
import { asyncTaskStatusColumn } from '@/components/async-task-columns';
import { createOperationColumn } from '@/components/ResponsiveTableActions';
import { useAuth } from '@/hooks/useAuth';
import { usePermission } from '@/hooks/usePermission';
import { useTaskProgressEvents } from '@/hooks/useAsyncTasks';
import { useAsyncTaskAction } from '@/hooks/queries/async-tasks';
import {
  appBuilderKeys,
  invalidateAfterAppBuilderAppChange,
  invalidateRuntimeAfterRelease,
  useAppBuilderPublicationTasks,
} from '@/hooks/queries/app-builder';
import { createdAtColumn, renderEllipsis } from '@/utils/table-columns';

export default function PublicationTasksPanel({ app }: Readonly<{ app: AppBuilderApp }>) {
  const query = useAppBuilderPublicationTasks(app.id);
  const qc = useQueryClient();
  const { user } = useAuth();
  const { hasPermission } = usePermission();
  const restart = useAsyncTaskAction('restart');
  const cancel = useAsyncTaskAction('cancel');
  const lastRelease = useRef<number | undefined>(undefined);
  useTaskProgressEvents((stateChanged) => {
    if (stateChanged) void query.refetch();
  });
  const tasks = query.data?.list;
  const latestSuccess = tasks?.find((task) => task.status === 'success');
  useEffect(() => {
    if (!latestSuccess || lastRelease.current === latestSuccess.id) return;
    lastRelease.current = latestSuccess.id;
    if (typeof latestSuccess.result?.version !== 'number' || latestSuccess.result.version <= (app.activeVersion ?? 0))
      return;
    invalidateAfterAppBuilderAppChange(qc, app.id);
    invalidateRuntimeAfterRelease(qc, app.id);
    void qc.invalidateQueries({ queryKey: appBuilderKeys.releases(app.id) });
  }, [app.id, app.activeVersion, latestSuccess, qc]);

  const columns: ColumnProps<AsyncTask>[] = [
    { title: '任务', dataIndex: 'title', minWidth: 160 },
    asyncTaskStatusColumn(),
    {
      title: '进度或失败原因',
      key: 'progress',
      width: 260,
      render: (_, task) =>
        task.errorMessage ? renderEllipsis(task.errorMessage) : <AsyncTaskProgress task={task} fluid />,
    },
    {
      title: '发布版本',
      dataIndex: 'result',
      width: 110,
      render: (_, task) => (typeof task.result?.version === 'number' ? `v${task.result.version}` : '—'),
    },
    createdAtColumn,
    createOperationColumn({
      width: 110,
      actions: (task: AsyncTask) => {
        const own = user?.id === task.createdBy || hasPermission('system:async-task:manage');
        const run = (action: 'restart' | 'cancel') =>
          (action === 'restart' ? restart : cancel).mutate(
            { params: { id: task.id } },
            {
              onSettled: () => {
                void query.refetch();
              },
            },
          );
        return [
          {
            key: 'cancel',
            label: '取消',
            hidden: !own || !ASYNC_TASK_ACTIVE_STATUSES.some((status) => task.status === status),
            onClick: () => run('cancel'),
          },
          {
            key: 'retry',
            label: '重试',
            hidden: !own || !['failed', 'cancelled'].includes(task.status),
            onClick: () => run('restart'),
          },
        ];
      },
    }),
  ];
  return (
    <>
      {query.isError && <Banner type="danger" description="发布任务加载失败" closeIcon={null} />}
      <ConfigurableTable
        columns={columns}
        dataSource={tasks ?? []}
        rowKey="id"
        pagination={false}
        loading={query.isLoading}
        refreshLoading={query.isFetching}
        onRefresh={() => void query.refetch()}
        empty={<Empty description="暂无发布任务" />}
      />
    </>
  );
}
