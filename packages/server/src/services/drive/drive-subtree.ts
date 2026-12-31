import { and, asc, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import type { DriveRole } from '@zenith/shared/drive';
import { db } from '../../db';
import { driveNodes, type DriveNodeRow } from '../../db/schema';
import type { DbExecutor } from '../../db/types';
import { requireRow } from '../../lib/db-assert';
import { buildWhere } from '../../lib/where-helpers';
import { exactTenantCondition, tenantScope } from '../../lib/tenant';
import { visibleNodeCondition, type DriveSubjectSet } from './drive-access.service';

// ─── 子树加载（含 ACL 裁剪）───────────────────────────────────────────────────

/** 加载子树（含根，未删除），按深度升序 */
export async function loadSubtree(
  executor: DbExecutor,
  rootId: number,
  opts: { includeDeleted?: boolean; where?: SQL } = {},
): Promise<DriveNodeRow[]> {
  return executor
    .select()
    .from(driveNodes)
    .where(
      buildWhere(
        sql`(${driveNodes.id} = ${rootId} OR ${driveNodes.ancestorIds} @> ARRAY[${rootId}]::integer[])`,
        opts.includeDeleted ? undefined : isNull(driveNodes.deletedAt),
        opts.where,
      ),
    )
    .orderBy(asc(driveNodes.depth), asc(driveNodes.id));
}

/**
 * 按主体视角加载可访问子树：SQL 精确过滤角色 ≥ minRole 的节点，
 * 再剪掉父节点不可达的"悬空"后代（不允许穿过不可见文件夹拿到里面的文件）。
 * 根节点自身不可达时返回空数组。
 */
export async function loadAccessibleSubtree(
  rootId: number,
  minRole: DriveRole,
  subjects: DriveSubjectSet,
  executor: DbExecutor = db,
): Promise<DriveNodeRow[]> {
  return (await loadAccessibleSubtrees([rootId], minRole, subjects, executor))[0];
}

export async function loadAccessibleSubtrees(
  rootIds: number[],
  minRole: DriveRole,
  subjects: DriveSubjectSet,
  executor: DbExecutor = db,
  verifiedTenantId?: number | null,
): Promise<DriveNodeRow[][]> {
  if (rootIds.length === 0) return [];
  const rows = await executor
    .select()
    .from(driveNodes)
    .where(
      buildWhere(
        or(
          inArray(driveNodes.id, rootIds),
          sql`${driveNodes.ancestorIds} && ${sql.param(rootIds, driveNodes.ancestorIds)}::integer[]`,
        ),
        isNull(driveNodes.deletedAt),
        verifiedTenantId === undefined
          ? tenantScope(driveNodes)
          : exactTenantCondition(driveNodes.tenantId, verifiedTenantId),
        visibleNodeCondition(subjects, minRole),
      ),
    )
    .orderBy(asc(driveNodes.depth), asc(driveNodes.id));
  const trees = new Map(rootIds.map((id) => [id, { reachable: new Set<number>(), rows: [] as DriveNodeRow[] }]));
  for (const row of rows) {
    for (const id of [...row.ancestorIds, row.id]) {
      const tree = trees.get(id);
      if (tree && (row.id === id || (row.parentId !== null && tree.reachable.has(row.parentId)))) {
        tree.reachable.add(row.id);
        tree.rows.push(row);
      }
    }
  }
  return rootIds.map((id) => trees.get(id)?.rows ?? []);
}

export async function ensureNodeWithinShare(
  root: DriveNodeRow,
  nodeId: number,
  subjects: DriveSubjectSet,
  minRole: DriveRole = 'viewer',
): Promise<DriveNodeRow> {
  return (await ensureNodesWithinShare(db, root, [nodeId], subjects, minRole))[0];
}

export async function ensureNodesWithinShare(
  executor: DbExecutor,
  root: DriveNodeRow,
  nodeIds: number[],
  subjects: DriveSubjectSet,
  minRole: DriveRole,
): Promise<DriveNodeRow[]> {
  const children = nodeIds.filter((id) => id !== root.id);
  const rows =
    children.length === 0
      ? []
      : await executor
          .select()
          .from(driveNodes)
          .where(
            and(
              inArray(driveNodes.id, children),
              eq(driveNodes.spaceId, root.spaceId),
              exactTenantCondition(driveNodes.tenantId, root.tenantId),
              sql`${driveNodes.ancestorIds} @> ARRAY[${root.id}]::integer[]`,
              isNull(driveNodes.deletedAt),
            ),
          );
  const byId = new Map(rows.map((row) => [row.id, row]));
  byId.set(root.id, root);
  const nodes = nodeIds.map((id) => requireRow(byId.get(id), '文件不存在'));
  const ids = [
    ...new Set(
      nodes.flatMap((node) => {
        const path = [...node.ancestorIds, node.id];
        return path.slice(path.indexOf(root.id));
      }),
    ),
  ];
  const accessible = await executor
    .select({ id: driveNodes.id })
    .from(driveNodes)
    .where(
      and(
        inArray(driveNodes.id, ids),
        eq(driveNodes.spaceId, root.spaceId),
        exactTenantCondition(driveNodes.tenantId, root.tenantId),
        isNull(driveNodes.deletedAt),
        visibleNodeCondition(subjects, minRole),
      ),
    );
  if (accessible.length !== ids.length) throw new HTTPException(404, { message: '文件不存在或不可分享' });
  return nodes;
}
