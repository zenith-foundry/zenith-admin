/**
 * 租户服务单测。
 *
 * listTenants 批量加载分页租户、最新订阅摘要与分组用户数，
 * 查询次数固定为常数，与 pageSize 无关（避免逐行回表或 N+1）。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../db', () => {
  const db = {
    select: vi.fn(),
    insert: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    $count: vi.fn(),
    query: { tenants: { findMany: vi.fn(), findFirst: vi.fn() } },
    transaction: vi.fn(async (callback: (tx: typeof db) => unknown) => callback(db)),
  };
  return { db };
});

// redis 在模块加载时即建连（lib/permissions → lib/redis），单测中隔离掉
vi.mock('../../lib/redis', () => ({
  default: { get: vi.fn(), set: vi.fn(), del: vi.fn(), scan: vi.fn() },
}));

vi.mock('../../lib/session-manager', () => ({
  forceLogoutAllByUsers: vi.fn(async () => []),
}));

vi.mock('../../lib/logger', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { db } from '../../db';
import { runWithCurrentUser } from '../../lib/context';
import { loadRevealValue } from '../../lib/data-mask/reveal';
import { forceLogoutAllByUsers } from '../../lib/session-manager';
import { listTenants, updateTenant } from './tenants.service';

const dbMock = vi.mocked(db);
const forceLogoutMock = vi.mocked(forceLogoutAllByUsers);

// oxlint-disable-next-line typescript/no-explicit-any
function createChain(result: unknown[]): any {
  const chain: Record<string, unknown> = {};
  for (const m of [
    'from',
    'leftJoin',
    'innerJoin',
    'where',
    'limit',
    'offset',
    'orderBy',
    'groupBy',
    'set',
    'values',
    'returning',
    '$dynamic',
  ]) {
    chain[m] = vi.fn(() => chain);
  }
  chain.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
    Promise.resolve(result).then(resolve, reject);
  return chain;
}

function tenantRow(id: number) {
  return {
    id,
    name: `租户${id}`,
    code: `t${id}`,
    logo: null,
    contactName: null,
    contactPhone: null,
    status: 'enabled',
    remark: null,
    createdBy: null,
    updatedBy: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function subscriptionSummaryRow(tenantId: number) {
  return {
    tenantId,
    status: 'active',
    seats: 50,
    currentPeriodEnd: new Date('2027-01-01T00:00:00Z'),
    planName: '专业版',
    planCode: 'professional',
  };
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe('listTenants', () => {
  it('pageSize=200 时用户统计与订阅摘要查询数固定，与 pageSize 无关', async () => {
    const rows = Array.from({ length: 200 }, (_, i) => tenantRow(i + 1));
    dbMock.$count.mockResolvedValueOnce(200);
    const mainChain = createChain(rows);
    const summaryChain = createChain(rows.map((tenant) => subscriptionSummaryRow(tenant.id)));
    const userCountChain = createChain(rows.map((tenant) => ({ tenantId: tenant.id, count: 3 })));
    dbMock.select.mockReturnValueOnce(mainChain).mockReturnValueOnce(summaryChain).mockReturnValueOnce(userCountChain);

    const res = await listTenants({ page: 1, pageSize: 200 });

    // 主查询 + 订阅摘要 + 用户统计（共 3 次），与 pageSize 无关
    expect(dbMock.select).toHaveBeenCalledTimes(3);
    // $count 只用于 total，不用于逐行统计
    expect(dbMock.$count).toHaveBeenCalledTimes(1);
    expect(res.list).toHaveLength(200);
    expect(res.total).toBe(200);
    expect(res.list[0]).toMatchObject({ userCount: 3, planCode: 'professional', seatLimit: 50 });
  });

  it('聚合结果按 tenantId 对号入座，无用户的租户计 0，无订阅的租户订阅字段为 null', async () => {
    const rows = [tenantRow(10), tenantRow(20), tenantRow(30)];
    dbMock.$count.mockResolvedValueOnce(3);
    dbMock.select
      .mockReturnValueOnce(createChain(rows))
      .mockReturnValueOnce(createChain([subscriptionSummaryRow(10), subscriptionSummaryRow(30)]))
      .mockReturnValueOnce(
        createChain([
          { tenantId: 10, count: 7 },
          { tenantId: 20, count: 0 },
          { tenantId: 30, count: 1 },
        ]),
      );

    const res = await listTenants({ page: 1, pageSize: 20 });

    expect(res.list.map((t) => [t.id, t.userCount])).toEqual([
      [10, 7],
      [20, 0],
      [30, 1],
    ]);
    expect(res.list[0]).toMatchObject({ planName: '专业版', seatLimit: 50, subscriptionStatus: 'active' });
    expect(res.list[1]).toMatchObject({ planName: null, seatLimit: null, subscriptionStatus: null });
    expect(res.list[2]).toMatchObject({ planName: '专业版', seatLimit: 50 });
  });

  it('本页没有租户时不发订阅摘要查询', async () => {
    dbMock.$count.mockResolvedValueOnce(0);
    dbMock.select.mockReturnValueOnce(createChain([]));

    const res = await listTenants({ page: 99, pageSize: 20 });

    expect(res.list).toEqual([]);
    expect(dbMock.select).toHaveBeenCalledTimes(1);
  });
});

/**
 * 停用租户必须像禁用用户一样立即吊销在线会话：鉴权主体校验带进程内缓存后，
 * 若只改库不吊销，已签发的 access token 会在缓存窗口内继续通过鉴权。
 */
describe('updateTenant 会话吊销', () => {
  function arrangeUpdate(updatedRow: ReturnType<typeof tenantRow>, tenantUserIds: number[]) {
    dbMock.update.mockReturnValueOnce(createChain([updatedRow]));
    if (tenantUserIds.length > 0) {
      dbMock.select.mockReturnValueOnce(createChain(tenantUserIds.map((id) => ({ id }))));
    }
    // getTenant：租户行 + 订阅摘要
    dbMock.select.mockReturnValueOnce(createChain([updatedRow])).mockReturnValueOnce(createChain([]));
  }

  it('status 改为 disabled → 吊销该租户全部用户的会话', async () => {
    arrangeUpdate({ ...tenantRow(9), status: 'disabled' }, [11, 12, 13]);
    forceLogoutMock.mockResolvedValueOnce(['jti-a', 'jti-b']);

    await updateTenant(9, { status: 'disabled' });

    expect(forceLogoutMock).toHaveBeenCalledTimes(1);
    expect(forceLogoutMock).toHaveBeenCalledWith([11, 12, 13]);
  });

  it('仅改名称等无关字段（租户仍可用）→ 不扫描会话', async () => {
    dbMock.update.mockReturnValueOnce(createChain([{ ...tenantRow(9), name: '新名' }]));
    dbMock.select
      .mockReturnValueOnce(createChain([{ ...tenantRow(9), name: '新名' }]))
      .mockReturnValueOnce(createChain([]));

    await updateTenant(9, { name: '新名' });

    expect(forceLogoutMock).not.toHaveBeenCalled();
    // 只查租户本身与订阅摘要，不为扫描会话发用户查询
    expect(dbMock.select).toHaveBeenCalledTimes(2);
  });

  it('已停用租户改名（status 未传）→ 不重复吊销', async () => {
    dbMock.update.mockReturnValueOnce(createChain([{ ...tenantRow(9), status: 'disabled', name: '新名' }]));
    dbMock.select
      .mockReturnValueOnce(createChain([{ ...tenantRow(9), status: 'disabled', name: '新名' }]))
      .mockReturnValueOnce(createChain([]));

    await updateTenant(9, { name: '新名' });

    expect(forceLogoutMock).not.toHaveBeenCalled();
  });

  it('会话存储故障不阻断停用本身', async () => {
    arrangeUpdate({ ...tenantRow(9), status: 'disabled' }, [11]);
    forceLogoutMock.mockRejectedValueOnce(new Error('redis down'));

    await expect(updateTenant(9, { status: 'disabled' })).resolves.toMatchObject({ id: 9, status: 'disabled' });
  });
});

describe('Tenant reveal source', () => {
  it('denies tenant accounts and allows platform admins', async () => {
    const row = { ...tenantRow(9), contactPhone: '13800000000' };
    dbMock.select
      .mockReturnValueOnce(createChain([row]))
      .mockReturnValueOnce(createChain([]))
      .mockReturnValueOnce(createChain([row]))
      .mockReturnValueOnce(createChain([]));

    const tenantUser = { userId: 5, username: 'tenant-admin', roles: ['tenant_admin'], tenantId: 9 };
    await expect(
      runWithCurrentUser(tenantUser, () => loadRevealValue('Tenant', 9, 'contactPhone')),
    ).rejects.toMatchObject({ status: 404 });

    const platformAdmin = { userId: 1, username: 'admin', roles: ['super_admin'], tenantId: null };
    await expect(runWithCurrentUser(platformAdmin, () => loadRevealValue('Tenant', 9, 'contactPhone'))).resolves.toBe(
      '13800000000',
    );
  });
});
