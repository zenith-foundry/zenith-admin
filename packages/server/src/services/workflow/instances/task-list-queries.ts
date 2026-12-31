import type { WorkflowFlowData } from '@zenith/shared/workflow';
import { count, eq, getTableColumns, sql, type SQL } from 'drizzle-orm';
import { db } from '../../../db';
import { users, workflowDefinitions, workflowInstances, workflowTasks } from '../../../db/schema';
import { withPagination } from '../../../lib/where-helpers';

const {
  definitionSnapshot,
  formData,
  formSnapshot,
  draftIntent: _draftIntent,
  ...pendingInstanceColumns
} = getTableColumns(workflowInstances);
/** 实例列表窄投影（剔除 definitionSnapshot/formSnapshot/formData/draftIntent 重型 jsonb），flowData 单独以子字段提取 */
export const workflowInstanceListColumns = pendingInstanceColumns;
export const workflowInstanceFlowData = sql<WorkflowFlowData | null>`(${definitionSnapshot}->'flowData')`;
/** 列表卡片仅需流程开关与节点名称，避免把节点按钮、条件、连线等大字段返回 Node。 */
export const workflowInstanceListFlowData = sql<WorkflowFlowData | null>`(
  select case when ${definitionSnapshot} is null then null else jsonb_build_object(
    'settings', jsonb_build_object(
      'allowWithdraw', ${definitionSnapshot}#>'{flowData,settings,allowWithdraw}',
      'allowResubmit', ${definitionSnapshot}#>'{flowData,settings,allowResubmit}',
      'allowComment', ${definitionSnapshot}#>'{flowData,settings,allowComment}'
    ),
    'nodes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'data', jsonb_build_object('key', node#>'{data,key}', 'label', node#>'{data,label}')
      ))
      from jsonb_array_elements(coalesce(${definitionSnapshot}#>'{flowData,nodes}', '[]'::jsonb)) as nodes(node)
    ), '[]'::jsonb)
  ) end
)`;
const pendingFlow = workflowInstanceFlowData;
const pendingNeedsForm = sql`jsonb_path_exists(${pendingFlow}, '$.nodes[*].data ? (@.assigneeType == "approverSelect")')`;
const summaryKeys = sql`(${pendingFlow}#>'{settings,summaryFields}')`;
const pendingHasSummary = sql`jsonb_typeof(${summaryKeys}) = 'array' AND ${summaryKeys} <> '[]'::jsonb`;

const nameColumns = {
  definitionName: workflowDefinitions.name,
  initiatorName: users.nickname,
  initiatorAvatar: users.avatar,
};

export function selectPendingTaskJoinedInstanceRows() {
  return db
    .select({
      inst: pendingInstanceColumns,
      flowData: pendingFlow,
      formData: sql`CASE WHEN ${pendingNeedsForm} THEN ${formData} WHEN (${pendingHasSummary}) THEN (
      SELECT jsonb_object_agg(summary.key, ${formData}->summary.key)
      FROM jsonb_array_elements_text(${summaryKeys}) AS summary(key)
      WHERE ${formData} ? summary.key
    ) END`.mapWith(formData),
      formSnapshot: sql`CASE WHEN (${pendingHasSummary}) THEN ${formSnapshot} END`.mapWith(formSnapshot),
      customAction: sql<boolean>`coalesce(${definitionSnapshot}#>>'{customForm,actionComponent}', '') <> ''`,
      ...nameColumns,
      task: {
        id: workflowTasks.id,
        nodeType: workflowTasks.nodeType,
        nodeKey: workflowTasks.nodeKey,
        nodeName: workflowTasks.nodeName,
        taskKind: workflowTasks.taskKind,
        activationId: workflowTasks.activationId,
        delegatedFromId: workflowTasks.delegatedFromId,
        delegationMode: workflowTasks.delegationMode,
        slaDeadline: workflowTasks.slaDeadline,
      },
    })
    .from(workflowTasks)
    .innerJoin(workflowInstances, eq(workflowTasks.instanceId, workflowInstances.id))
    .leftJoin(workflowDefinitions, eq(workflowInstances.definitionId, workflowDefinitions.id))
    .leftJoin(users, eq(workflowInstances.initiatorId, users.id));
}

/** 抄送/已办列表共用的 count + 分页双查询（并行执行） */
export async function queryTaskJoinedInstancePage(opts: {
  where: SQL | undefined;
  orderBy: SQL;
  page: number;
  pageSize: number;
}) {
  const [[{ total }], rows] = await Promise.all([
    db
      .select({ total: count() })
      .from(workflowTasks)
      .innerJoin(workflowInstances, eq(workflowTasks.instanceId, workflowInstances.id))
      .leftJoin(workflowDefinitions, eq(workflowInstances.definitionId, workflowDefinitions.id))
      .where(opts.where),
    withPagination(
      db
        .select({
          inst: pendingInstanceColumns,
          flowData: workflowInstanceListFlowData,
          ...nameColumns,
          // 已办/抄送消费者仅需以下任务字段（签名/附件/意见等重字段不拉取）
          task: {
            id: workflowTasks.id,
            instanceId: workflowTasks.instanceId,
            nodeKey: workflowTasks.nodeKey,
            nodeName: workflowTasks.nodeName,
            nodeType: workflowTasks.nodeType,
            activationId: workflowTasks.activationId,
            status: workflowTasks.status,
            actionAt: workflowTasks.actionAt,
            decision: workflowTasks.decision,
            ccReadAt: workflowTasks.ccReadAt,
            createdAt: workflowTasks.createdAt,
          },
        })
        .from(workflowTasks)
        .innerJoin(workflowInstances, eq(workflowTasks.instanceId, workflowInstances.id))
        .leftJoin(workflowDefinitions, eq(workflowInstances.definitionId, workflowDefinitions.id))
        .leftJoin(users, eq(workflowInstances.initiatorId, users.id))
        .where(opts.where)
        .orderBy(opts.orderBy)
        .$dynamic(),
      opts.page,
      opts.pageSize,
    ),
  ]);
  return { total: Number(total), rows };
}
