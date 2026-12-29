import type { WorkflowNodeConfig } from '@zenith/shared/workflow';
import { expect, it, vi } from 'vitest';
import type { DbExecutor } from '../../db/types';
import {
  buildStarterContext,
  createPreviewAssigneeResolver,
  resolveAssigneeIds,
} from './workflow-assignee-resolver.service';

function organization() {
  const select = vi.fn((fields: Record<string, unknown>) => {
    const rows =
      'parentId' in fields
        ? [
            { id: 10, parentId: 11, leaderId: 23 },
            { id: 11, parentId: null, leaderId: 24 },
          ]
        : 'deptId' in fields
          ? [{ deptId: 10 }]
          : 'leaderId' in fields
            ? [{ leaderId: 23 }]
            : [{ id: 23 }, { id: 24 }];
    const chain = {
      from: () => chain,
      innerJoin: () => chain,
      where: () => chain,
      limit: () => chain,
      then: (resolve: (rows: unknown[]) => unknown) => Promise.resolve(rows).then(resolve),
    };
    return chain;
  });
  return { select, ctx: { initiatorId: 7, tenantId: 3, executor: { select } as unknown as DbExecutor } };
}

const manager: WorkflowNodeConfig = { key: 'approve', label: '主管审批', type: 'approve', assigneeType: 'manager' };

it.each([1, 5, 20])('每次预览的 %i 个同级主管节点共用 3 次读取', async (count) => {
  const { select, ctx } = organization();
  const nodes = Array.from({ length: count }, (_, index) => ({ ...manager, key: `approve-${index}` }));

  const baseline = await Promise.all(nodes.map((node) => resolveAssigneeIds(node, ctx)));
  expect(select).toHaveBeenCalledTimes(count * 3);

  select.mockClear();
  const resolve = createPreviewAssigneeResolver(ctx);
  expect(await Promise.all(nodes.map(resolve))).toEqual(baseline);
  expect(select).toHaveBeenCalledTimes(3);
});

it('不同主管层级分别解析，新的预览重新读取组织数据', async () => {
  const { select, ctx } = organization();
  const resolve = createPreviewAssigneeResolver(ctx);
  expect(await Promise.all([resolve(manager), resolve({ ...manager, managerLevel: 2 })])).toEqual([[23], [24]]);
  select.mockClear();
  expect(await createPreviewAssigneeResolver(ctx)(manager)).toEqual([23]);
  expect(select).toHaveBeenCalledTimes(3);
});

it('等待部门结果时已发出角色和岗位查询', async () => {
  const dept = Promise.withResolvers<unknown[]>();
  const select = vi.fn((fields: Record<string, unknown>) => {
    const chain = {
      from: () => chain,
      innerJoin: () => chain,
      where: () => chain,
      limit: () => dept.promise,
      then: (resolve: (rows: unknown[]) => unknown) =>
        Promise.resolve('roleId' in fields ? [{ roleId: 8 }] : [{ positionId: 9 }]).then(resolve),
    };
    return chain;
  });
  const result = buildStarterContext(7, 3, { select } as unknown as DbExecutor);
  expect(select.mock.calls.map(([fields]) => Object.keys(fields)[0])).toEqual(['deptId', 'roleId', 'positionId']);
  dept.resolve([]);
  expect(await result).toMatchObject({ deptIds: [], roleIds: [8], postIds: [9] });
});
