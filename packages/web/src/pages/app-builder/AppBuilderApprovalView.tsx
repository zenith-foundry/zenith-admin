import { Banner, Descriptions, Empty } from '@douyinfe/semi-ui';
import type { WorkflowBusinessFormProps } from '@/components/workflow/BusinessFormHost';
import PageLoading from '@/components/PageLoading';
import { useAppBuilderWorkflowChange } from '@/hooks/queries/app-builder';
import { CHANGE_STATUS_LABELS } from './definition-utils';

export default function AppBuilderApprovalView({
  bizId,
  instanceId,
  requestClient,
}: Readonly<WorkflowBusinessFormProps>) {
  const { data, isLoading, error } = useAppBuilderWorkflowChange(Number(bizId), instanceId ?? 0, requestClient);
  if (isLoading) return <PageLoading inline />;
  if (error) return <Banner type="warning" closeIcon={null} description={error.message} />;
  if (!data) return <Empty description="未找到关联变更" />;
  return (
    <Descriptions
      align="left"
      data={[
        { key: '变更', value: `${data.model} #${data.recordId}` },
        { key: '动作', value: data.action },
        { key: '业务状态', value: CHANGE_STATUS_LABELS[data.status] },
        ...Object.entries(data.values ?? {}).map(([field, value]) => ({
          key: field,
          value: value === null ? '清空' : String(value),
        })),
      ]}
    />
  );
}
