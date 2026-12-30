import { departments } from '../../db/schema';
import type { DbExecutor } from '../../db/types';
import { exactTenantCondition } from '../../lib/tenant';

interface DeptNode {
  parentId: number | null;
  leaderId: number | null;
}

/**
 * 惰性部门树：首次访问时拉取一次全量部门，之后在同一实例内复用。
 *
 * 关键在「惰性」——未命中部门相关分支的审批人类型（user / initiator / formUser /
 * post / userGroup / expression 等）不会产生任何查询。批量场景（如一次实例化里
 * 解析多个节点）可通过 ResolveAssigneeContext.deptTree 复用同一实例，避免逐节点重复拉取。
 */
export function createDeptTree(exec: DbExecutor, tenantId: number | null) {
  let nodesPromise: Promise<Map<number, DeptNode>> | null = null;
  let childrenIndex: Map<number, number[]> | null = null;

  function nodes(): Promise<Map<number, DeptNode>> {
    nodesPromise ??= (async () => {
      const rows = await exec
        .select({ id: departments.id, parentId: departments.parentId, leaderId: departments.leaderId })
        .from(departments)
        .where(exactTenantCondition(departments.tenantId, tenantId));
      const map = new Map<number, DeptNode>();
      for (const r of rows) map.set(r.id, { parentId: r.parentId, leaderId: r.leaderId });
      return map;
    })();
    return nodesPromise;
  }

  /** parentId → 子部门 ID 列表；只在首次展开子树时构建一次 */
  async function children(): Promise<Map<number, number[]>> {
    if (childrenIndex) return childrenIndex;
    const map = await nodes();
    const index = new Map<number, number[]>();
    for (const [id, node] of map) {
      const pid = node.parentId;
      if (pid === null || pid === 0) continue;
      const siblings = index.get(pid);
      if (siblings) siblings.push(id);
      else index.set(pid, [id]);
    }
    childrenIndex = index;
    return index;
  }

  return {
    /** 部门负责人；部门不存在或未设置负责人返回 null */
    async leaderOf(deptId: number): Promise<number | null> {
      return (await nodes()).get(deptId)?.leaderId ?? null;
    },

    /** 上级部门 ID；已到顶层或部门不存在返回 null */
    async parentOf(deptId: number): Promise<number | null> {
      const parentId = (await nodes()).get(deptId)?.parentId ?? null;
      return parentId === 0 ? null : parentId;
    },

    /** 从给定部门向上走 levels 层；中途到顶或断链返回 null */
    async walkUp(startDeptId: number, levels: number): Promise<number | null> {
      const map = await nodes();
      let current: number | null = startDeptId;
      for (let i = 0; i < levels && current !== null; i++) {
        const parentId: number | null = map.get(current)?.parentId ?? null;
        if (parentId === null || parentId === 0) return null;
        current = parentId;
      }
      return current;
    },

    /** 部门及其所有上级部门 ID（含自身）；用于发起人维度条件「选父部门覆盖子部门」语义 */
    async ancestors(deptId: number): Promise<number[]> {
      const map = await nodes();
      const chain: number[] = [];
      const seen = new Set<number>();
      let current: number | null = deptId;
      while (current !== null && current !== 0 && !seen.has(current)) {
        seen.add(current);
        chain.push(current);
        current = map.get(current)?.parentId ?? null;
      }
      return chain;
    },

    /** 部门及其所有子部门 ID（含起始部门） */
    async withChildren(rootIds: readonly number[]): Promise<number[]> {
      const index = await children();
      const all = new Set<number>(rootIds);
      let frontier = [...rootIds];
      while (frontier.length > 0) {
        const next: number[] = [];
        for (const parentId of frontier) {
          for (const childId of index.get(parentId) ?? []) {
            if (!all.has(childId)) {
              all.add(childId);
              next.push(childId);
            }
          }
        }
        frontier = next;
      }
      return [...all];
    },
  };
}

export type DeptTree = ReturnType<typeof createDeptTree>;
