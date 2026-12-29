/**
 * 席位配额单测（License 部署级 + 租户订阅席位双层上限）。
 *
 * 覆盖：
 * - getTenantUserLimit：多租户关闭/平台级 → null；无订阅/非活跃订阅 → 0；活跃订阅 → 席位数
 * - reserveTenantSeats：advisory lock 后同事务 count 校验；
 *   required 模式 License 席位超限 400；租户席位边界判定
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const configMock = vi.hoisted(() => ({ multiTenantMode: true, licenseMode: 'off' as string }));
vi.mock('../config', () => ({ config: configMock }));

vi.mock('../db', () => {
  const db = { select: vi.fn(), $count: vi.fn(), insert: vi.fn() };
  return { db };
});

const getLicenseSnapshotMock = vi.hoisted(() => vi.fn());
vi.mock('./licensing', () => ({ getLicenseSnapshot: getLicenseSnapshotMock }));

// logger 在模块加载时读取 config.log 配置，单测中隔离掉
vi.mock('./logger', () => ({ default: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { db } from '../db';
import { getTenantUserLimit, reserveTenantSeats, resolveTenantUserLimit } from './tenant-quota';

const dbMock = vi.mocked(db);

// oxlint-disable-next-line typescript/no-explicit-any
function createChain(result: unknown[]): any {
  const chain: Record<string, unknown> = {};
  for (const m of ['from', 'where', 'orderBy', 'limit']) {
    chain[m] = vi.fn(() => chain);
  }
  chain.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
    Promise.resolve(result).then(resolve, reject);
  return chain;
}

/** 模拟事务执行器：execute（advisory lock）+ select 链 */
function createTxMock(selectResults: unknown[][]) {
  let i = 0;
  return {
    execute: vi.fn(async () => undefined),
    select: vi.fn(() => createChain(selectResults[i++] ?? [])),
  };
}

/** 模拟 reserveTenantSeats 内事务读取：订阅席位 + 当前用户数。 */
function tenantReserveTx(subscription: { seats: number; status: string } | null, count: number) {
  const results: unknown[][] = [];
  results.push(subscription ? [subscription] : []);
  results.push([{ count }]);
  return createTxMock(results);
}

beforeEach(() => {
  vi.clearAllMocks();
  configMock.multiTenantMode = true;
  configMock.licenseMode = 'off';
});

describe('getTenantUserLimit', () => {
  it('多租户模式关闭 → null（不限制，不查库）', async () => {
    configMock.multiTenantMode = false;
    expect(await getTenantUserLimit(1)).toBeNull();
    expect(dbMock.select).not.toHaveBeenCalled();
  });

  it('tenantId 为空（平台级用户）→ null', async () => {
    expect(await getTenantUserLimit(null)).toBeNull();
    expect(await getTenantUserLimit(undefined)).toBeNull();
  });

  it('无订阅 → 0（禁止继续新增用户）', async () => {
    dbMock.select.mockReturnValueOnce(createChain([]));
    expect(await getTenantUserLimit(1)).toBe(0);
  });

  it.each(['trialing', 'active', 'past_due'])('订阅状态 %s → 取订阅席位数', async (status) => {
    dbMock.select.mockReturnValueOnce(createChain([{ seats: 50, status }]));
    expect(await getTenantUserLimit(1)).toBe(50);
  });

  it.each(['suspended', 'expired', 'canceled'])('订阅状态 %s → 0', async (status) => {
    dbMock.select.mockReturnValueOnce(createChain([{ seats: 50, status }]));
    expect(await getTenantUserLimit(1)).toBe(0);
  });
});

describe('resolveTenantUserLimit', () => {
  it('租户与套餐都未设上限 → null（不限制）', () => {
    expect(resolveTenantUserLimit(null, null)).toBeNull();
    expect(resolveTenantUserLimit(undefined, undefined)).toBeNull();
  });

  it('仅一方设置上限 → 取已设置的一方', () => {
    expect(resolveTenantUserLimit(50, null)).toBe(50);
    expect(resolveTenantUserLimit(null, 20)).toBe(20);
    expect(resolveTenantUserLimit(undefined, 30)).toBe(30);
  });

  it('双方均设置上限 → 取最小值（套餐可能比租户更严格）', () => {
    expect(resolveTenantUserLimit(50, 20)).toBe(20);
    expect(resolveTenantUserLimit(10, 30)).toBe(10);
    expect(resolveTenantUserLimit(20, 20)).toBe(20);
  });
});

describe('reserveTenantSeats', () => {
  it('先取事务级 advisory lock 再校验', async () => {
    const tx = createTxMock([]);
    configMock.multiTenantMode = false;
    // oxlint-disable-next-line typescript/no-explicit-any
    await reserveTenantSeats(tx as any, null);
    expect(tx.execute).toHaveBeenCalledTimes(1);
  });

  it('租户席位：新增后恰好等于上限 → 通过（边界允许）', async () => {
    const tx = tenantReserveTx({ seats: 10, status: 'active' }, 9);
    // oxlint-disable-next-line typescript/no-explicit-any
    await expect(reserveTenantSeats(tx as any, 1)).resolves.toBeUndefined();
  });

  it('租户席位：新增后超过上限 → 400', async () => {
    const tx = tenantReserveTx({ seats: 10, status: 'active' }, 10);
    // oxlint-disable-next-line typescript/no-explicit-any
    await expect(reserveTenantSeats(tx as any, 1)).rejects.toMatchObject({
      status: 400,
      message: '该租户席位已达上限（10），无法新增',
    });
  });

  it('required 模式：License 席位超限 → 400（拒绝新增，存量不受影响）', async () => {
    configMock.licenseMode = 'required';
    getLicenseSnapshotMock.mockResolvedValueOnce({
      licenseRowId: 1,
      payload: { limits: { maxUsers: 100, maxTenants: null, maxNodes: null } },
    });
    const tx = createTxMock([[{ count: 100 }]]);
    // oxlint-disable-next-line typescript/no-explicit-any
    await expect(reserveTenantSeats(tx as any, null)).rejects.toMatchObject({ status: 400 });
  });

  it('required 模式：License 未设席位上限 → 通过', async () => {
    configMock.licenseMode = 'required';
    configMock.multiTenantMode = false;
    getLicenseSnapshotMock.mockResolvedValueOnce({
      licenseRowId: 1,
      payload: { limits: { maxUsers: null, maxTenants: null, maxNodes: null } },
    });
    const tx = createTxMock([]);
    // oxlint-disable-next-line typescript/no-explicit-any
    await expect(reserveTenantSeats(tx as any, null)).resolves.toBeUndefined();
  });

  it('warn 模式：License 席位超限放行（祖父条款）', async () => {
    configMock.licenseMode = 'warn';
    configMock.multiTenantMode = false;
    getLicenseSnapshotMock.mockResolvedValueOnce({
      licenseRowId: 1,
      payload: { limits: { maxUsers: 10, maxTenants: null, maxNodes: null } },
    });
    dbMock.insert.mockReturnValueOnce({ values: vi.fn(() => ({ catch: vi.fn() })) } as never);
    const tx = createTxMock([[{ count: 10 }]]);
    // oxlint-disable-next-line typescript/no-explicit-any
    await expect(reserveTenantSeats(tx as any, null)).resolves.toBeUndefined();
  });

  it('required license passes while tenant seat limit still rejects', async () => {
    configMock.licenseMode = 'required';
    getLicenseSnapshotMock.mockResolvedValueOnce({
      licenseRowId: 1,
      payload: { limits: { maxUsers: 100, maxTenants: null, maxNodes: null } },
    });
    const tx = createTxMock([[{ count: 1 }], [{ seats: 2, status: 'active' }], [{ count: 2 }]]);
    // oxlint-disable-next-line typescript/no-explicit-any
    await expect(reserveTenantSeats(tx as any, 1)).rejects.toMatchObject({
      status: 400,
    });
  });
});
