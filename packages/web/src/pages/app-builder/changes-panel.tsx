import { createElement } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Empty, Modal, Tag, Toast, Typography } from '@douyinfe/semi-ui';
import type { ColumnProps } from '@douyinfe/semi-ui/lib/es/table';
import ConfigurableTable from '@/components/ConfigurableTable';
import { createOperationColumn } from '@/components/ResponsiveTableActions';
import { ExclusiveHotkeyScope } from '@/components/ExclusiveHotkeyScope';
import { usePagination } from '@/hooks/usePagination';
import { useAppBuilderChanges, useAppBuilderRuntime, useDecideAppBuilderChange } from '@/hooks/queries/app-builder';
import { listTableProps } from '@/utils/list-table-props';
import { dateTimeColumn, renderEllipsis } from '@/utils/table-columns';
import { confirmDanger } from '@/utils/confirm';
import { useAuth } from '@/hooks/useAuth';
import type { AppBuilderPendingChange } from '@zenith/shared/app-builder';
import { CHANGE_STATUS_LABELS } from './definition-utils';

function statusColor(status: string): 'orange' | 'green' | 'grey' | 'red' {
  if (status === 'pending') return 'orange';
  if (status === 'applied') return 'green';
  if (status === 'conflict') return 'red';
  return 'grey';
}

export default function ChangesPanel({ appId }: Readonly<{ appId: number }>) {
  const navigate = useNavigate();
  const { page, pageSize, buildPagination } = usePagination({ pageSize: 10 });
  const { user } = useAuth();
  const query = useAppBuilderChanges(appId, { page, pageSize });
  const runtimeQuery = useAppBuilderRuntime(appId);
  const decide = useDecideAppBuilderChange();
  const approvableModels = new Set(
    (runtimeQuery.data?.models ?? [])
      .filter((model) => model.policies.some((policy) => policy.operations.includes('approve')))
      .map((model) => model.key),
  );
  const canDecide = (change: AppBuilderPendingChange) =>
    change.status === 'pending' &&
    !change.workflowInstanceId &&
    change.requestedBy !== user?.id &&
    approvableModels.has(change.model);

  const runDecision = (change: AppBuilderPendingChange, decision: 'approve' | 'reject') => {
    const approve = decision === 'approve';
    const submit = async () => {
      await decide.mutateAsync({
        params: { id: appId, changeId: change.id },
        body: { decision, expectedRevision: change.revision },
      });
      Toast.success(approve ? '已通过变更' : '已驳回变更');
    };
    if (approve) {
      Modal.confirm({
        title: '通过变更',
        content: createElement(
          ExclusiveHotkeyScope,
          null,
          `确认通过 ${change.model} #${change.recordId} 的「${change.actionLabel || change.action}」变更？`,
        ),
        onOk: submit,
      });
      return;
    }
    confirmDanger({
      title: '驳回变更',
      content: `${change.model} #${change.recordId} 的「${change.actionLabel || change.action}」变更将被驳回`,
      okText: '驳回',
      onOk: submit,
    });
  };

  const columns: ColumnProps<AppBuilderPendingChange>[] = [
    {
      title: '变更对象',
      key: 'target',
      minWidth: 180,
      render: (_value, record) => (
        <span>
          {record.model} #{record.recordId}
        </span>
      ),
    },
    {
      title: '动作',
      dataIndex: 'action',
      width: 150,
      render: (_value: string, record) => record.actionLabel || record.action,
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 100,
      render: (value: string) => (
        <Tag size="small" color={statusColor(value)}>
          {CHANGE_STATUS_LABELS[value as keyof typeof CHANGE_STATUS_LABELS] ?? value}
        </Tag>
      ),
    },
    { title: '修订号', dataIndex: 'revision', width: 90 },
    {
      title: '动作输入',
      dataIndex: 'inputs',
      width: 220,
      render: (value: Record<string, unknown> | undefined) =>
        renderEllipsis(value && Object.keys(value).length ? JSON.stringify(value) : ''),
    },
    {
      title: '写入步骤',
      dataIndex: 'steps',
      width: 220,
      render: (_value: unknown, record) =>
        renderEllipsis(
          (record.steps ?? [])
            .map(
              (step) =>
                `${step.kind}:${step.model}${step.recordId ? `#${step.recordId}` : ''}${step.field ? `.${step.field}` : ''}`,
            )
            .join(' → '),
        ),
    },
    { title: '申请人', dataIndex: 'requestedBy', width: 100, render: (value: number) => `#${value}` },
    dateTimeColumn<AppBuilderPendingChange>('提交时间', 'createdAt'),
    createOperationColumn<AppBuilderPendingChange>({
      width: 150,
      actions: (record) => [
        {
          key: 'workflow',
          label: '查看流程',
          hidden: !record.workflowInstanceId,
          onClick: () =>
            void navigate({ to: '/workflow/instance/$id', params: { id: String(record.workflowInstanceId) } }),
        },
        {
          key: 'approve',
          label: '通过',
          hidden: !canDecide(record),
          loading: decide.isPending && decide.variables?.params.changeId === record.id,
          onClick: () => runDecision(record, 'approve'),
        },
        {
          key: 'reject',
          label: '驳回',
          danger: true,
          hidden: !canDecide(record),
          disabled: decide.isPending && decide.variables?.params.changeId === record.id,
          onClick: () => runDecision(record, 'reject'),
        },
      ],
    }),
  ];

  return (
    <div className="app-builder-model-section">
      <Typography.Text type="tertiary" size="small">
        台账内审批可在此办理。绑定工作流的变更从「查看流程」进入审批中心。
      </Typography.Text>
      <ConfigurableTable<AppBuilderPendingChange>
        columns={columns}
        {...listTableProps(query, { pagination: buildPagination })}
        empty={<Empty description="暂无待审批变更" />}
      />
      {query.isError && (
        <Typography.Text type="danger" size="small">
          变更列表加载失败
        </Typography.Text>
      )}
    </div>
  );
}
