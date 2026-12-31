import { and, asc, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { workflowInstanceContract, normalizeWorkflowFormSnapshot } from '@zenith/shared/workflow';
import type { QueryOutputOf } from '@zenith/shared/core';
import { keywordCondition, withPagination, buildWhere } from '../../../lib/where-helpers';
import { db } from '../../../db';
import { workflowDefinitions, workflowInstances, workflowTasks, users } from '../../../db/schema';
import { tenantCondition } from '../../../lib/tenant';
import { currentUser } from '../../../lib/context';
import { mapInstanceListItem } from './mapping';
import { workflowInstanceListColumns, workflowInstanceListFlowData } from './task-list-queries';
import { buildListResult } from '../../../lib/list-query';

/** 优先级排序：urgent > high > normal > low（用于审批/申请列表置顶加急） */
export const priorityRankOrder = sql`CASE ${workflowInstances.priority} WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END`;

export async function loadActiveNodeKeysByInstance(instanceIds: number[]): Promise<Map<number, string[]>> {
  if (instanceIds.length === 0) return new Map();
  const rows = await db
    .select({
      instanceId: workflowTasks.instanceId,
      nodeKey: workflowTasks.nodeKey,
    })
    .from(workflowTasks)
    .where(
      and(
        inArray(workflowTasks.instanceId, [...new Set(instanceIds)]),
        inArray(workflowTasks.status, ['pending', 'waiting']),
      ),
    )
    .orderBy(workflowTasks.id);
  const map = new Map<number, string[]>();
  for (const row of rows) {
    const keys = map.get(row.instanceId) ?? [];
    if (!keys.includes(row.nodeKey)) keys.push(row.nodeKey);
    map.set(row.instanceId, keys);
  }
  return map;
}

export async function listMyInstances(query: QueryOutputOf<typeof workflowInstanceContract.list>) {
  const user = currentUser();
  const { page, pageSize, status, priority, definitionId, keyword } = query;
  const where = buildWhere(
    eq(workflowInstances.initiatorId, user.userId),
    tenantCondition(workflowInstances, user),
    status ? eq(workflowInstances.status, status) : undefined,
    priority ? eq(workflowInstances.priority, priority) : undefined,
    definitionId !== undefined ? eq(workflowInstances.definitionId, definitionId) : undefined,
    keyword
      ? or(
          keywordCondition(keyword, [workflowInstances.title, workflowInstances.serialNo], 'ilike'),
          // Keep the subquery independent of the outer table alias used by relational queries.
          inArray(
            workflowInstances.definitionId,
            db
              .select({ id: workflowDefinitions.id })
              .from(workflowDefinitions)
              .where(keywordCondition(keyword, [workflowDefinitions.name], 'ilike')),
          ),
        )
      : undefined,
  );
  return buildListResult({
    page,
    pageSize,
    count: () => db.$count(workflowInstances, where),
    rows: async () => {
      // 窄投影：实例列仅 mapInstance 消费字段（definitionSnapshot 全量不拉，flowData 子字段单独提取；
      // formData/formSnapshot/draftIntent 为 mapInstance 返回字段且草稿编辑依赖，保留显式列）
      const rows = await withPagination(
        db
          .select({
            inst: {
              ...workflowInstanceListColumns,
              formData: workflowInstances.formData,
              formSnapshot: workflowInstances.formSnapshot,
              draftIntent: workflowInstances.draftIntent,
            },
            flowData: workflowInstanceListFlowData,
            definitionName: workflowDefinitions.name,
            initiatorName: users.nickname,
            initiatorAvatar: users.avatar,
          })
          .from(workflowInstances)
          .leftJoin(workflowDefinitions, eq(workflowInstances.definitionId, workflowDefinitions.id))
          .leftJoin(users, eq(workflowInstances.initiatorId, users.id))
          .where(where)
          .orderBy(
            ...(query.sortBy
              ? [query.sortOrder === 'asc' ? asc(workflowInstances.createdAt) : desc(workflowInstances.createdAt)]
              : [priorityRankOrder]),
            desc(workflowInstances.id),
          )
          .$dynamic(),
        page,
        pageSize,
      );
      const activeNodeKeys = await loadActiveNodeKeysByInstance(rows.map((row) => row.inst.id));
      return rows.map((r) => ({
        ...mapInstanceListItem(
          { ...r.inst, flowData: r.flowData },
          {
            definitionName: r.definitionName ?? null,
            initiatorName: r.initiatorName ?? null,
            initiatorAvatar: r.initiatorAvatar ?? null,
            currentNodeKeys: activeNodeKeys.get(r.inst.id),
          },
        ),
        // 与 mapInstance 返回形状对齐（列表契约 formData 可空）
        formData: (r.inst.formData ?? null) as Record<string, unknown> | null,
        draftIntent: r.inst.draftIntent ?? null,
        formSnapshot: normalizeWorkflowFormSnapshot(r.inst.formSnapshot),
        tasks: null,
        comments: undefined,
        consults: undefined,
      }));
    },
  });
}
