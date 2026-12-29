/**
 * 订阅功能集解析单测。
 *
 * 锁定三类关键语义：
 * 1. 「不限制」返回 null 的两种情形（多租户关闭 / 平台级视角）；
 * 2. fail-closed：无订阅、订阅非活跃状态、套餐被禁用时返回**空集**（全部可授权功能关闭），
 *    而不是回退为 null（那会静默变成全功能放行）；
 * 3. 进程内副本：同租户只回源一次，订阅/租户广播按键失效、套餐版本侧广播整段清空。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const configMock = vi.hoisted(() => ({ multiTenantMode: true }));
vi.mock('../config', () => ({ config: configMock }));

vi.mock('../db', () => ({
  db: { select: vi.fn() },
}));

// invalidation-bus 依赖 logger（其模块初始化读取 config.log），这里与 config 一样打桩
vi.mock('./logger', () => ({
  default: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));

import { db } from '../db';
import { dispatchInvalidation } from './invalidation-bus';
import { getTenantBillingStatus, getTenantPackageFeatureSet, resetTenantPackageFeatureCache } from './tenant-package';

const dbMock = vi.mocked(db);

/** 构造一次 select().from().innerJoin().where().orderBy().limit() 链，resolve 指定行 */
// oxlint-disable-next-line typescript/no-explicit-any
function createChain(result: unknown[]): any {
  const chain: Record<string, unknown> = {};
  for (const m of ['from', 'innerJoin', 'where', 'orderBy', 'limit']) chain[m] = vi.fn(() => chain);
  chain.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
    Promise.resolve(result).then(resolve, reject);
  return chain;
}

interface SubscriptionFixture {
  status: string;
  planStatus?: string;
  versionStatus?: string;
}

/**
 * 按 loadFeatureSet 的查询顺序排好 mock：
 * 1) tenants 存在性；2) 最新订阅 JOIN 版本/套餐；3) 活跃订阅再查功能键。
 */
function arrangeFeatureLoad(input: {
  tenantExists?: boolean;
  subscription?: SubscriptionFixture | null;
  features?: string[];
}) {
  if (input.tenantExists === false) {
    dbMock.select.mockReturnValueOnce(createChain([]));
    return;
  }
  dbMock.select.mockReturnValueOnce(createChain([{ id: 1 }]));
  if (!input.subscription) {
    dbMock.select.mockReturnValueOnce(createChain([]));
    return;
  }
  const subscription = {
    status: input.subscription.status,
    planVersionId: 10,
    planStatus: input.subscription.planStatus ?? 'enabled',
    versionStatus: input.subscription.versionStatus ?? 'published',
  };
  dbMock.select.mockReturnValueOnce(createChain([subscription]));
  const active =
    subscription.planStatus !== 'disabled' && ['trialing', 'active', 'past_due'].includes(subscription.status);
  if (active) {
    dbMock.select.mockReturnValueOnce(createChain((input.features ?? []).map((featureKey) => ({ featureKey }))));
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  resetTenantPackageFeatureCache();
  configMock.multiTenantMode = true;
});

describe('getTenantPackageFeatureSet', () => {
  it('多租户关闭时返回 null（不限制），不触发任何查询', async () => {
    configMock.multiTenantMode = false;
    expect(await getTenantPackageFeatureSet(1)).toBeNull();
    expect(dbMock.select).not.toHaveBeenCalled();
  });

  it('tenantId 为空（平台级视角）时返回 null', async () => {
    expect(await getTenantPackageFeatureSet(null)).toBeNull();
    expect(await getTenantPackageFeatureSet(undefined)).toBeNull();
    expect(dbMock.select).not.toHaveBeenCalled();
  });

  it('租户不存在时返回空集（fail-closed）', async () => {
    arrangeFeatureLoad({ tenantExists: false });
    const set = await getTenantPackageFeatureSet(1);
    expect(set).toBeInstanceOf(Set);
    expect(set!.size).toBe(0);
    expect(dbMock.select).toHaveBeenCalledTimes(1);
  });

  it('租户无订阅时返回空集（fail-closed）', async () => {
    arrangeFeatureLoad({ subscription: null });
    const set = await getTenantPackageFeatureSet(1);
    expect(set).toBeInstanceOf(Set);
    expect(set!.size).toBe(0);
    expect(dbMock.select).toHaveBeenCalledTimes(2);
  });

  it.each(['suspended', 'expired', 'canceled'])('订阅状态 %s 时返回空集', async (status) => {
    arrangeFeatureLoad({ subscription: { status } });
    const set = await getTenantPackageFeatureSet(1);
    expect(set!.size).toBe(0);
    expect(dbMock.select).toHaveBeenCalledTimes(2);
  });

  it.each(['trialing', 'active', 'past_due'])('订阅状态 %s 且套餐启用时返回套餐版本功能集', async (status) => {
    arrangeFeatureLoad({ subscription: { status }, features: ['wiki', 'workflow'] });
    const set = await getTenantPackageFeatureSet(1);
    expect([...set!].sort()).toEqual(['wiki', 'workflow']);
    expect(dbMock.select).toHaveBeenCalledTimes(3);
  });

  it('套餐被禁用时返回空集（fail-closed，而不是 null）', async () => {
    arrangeFeatureLoad({ subscription: { status: 'active', planStatus: 'disabled' }, features: ['wiki'] });
    const set = await getTenantPackageFeatureSet(1);
    expect(set).toBeInstanceOf(Set);
    expect(set!.size).toBe(0);
  });

  it('活跃订阅但套餐版本未分配任何功能 → 空集', async () => {
    arrangeFeatureLoad({ subscription: { status: 'active' }, features: [] });
    const set = await getTenantPackageFeatureSet(1);
    expect(set).toBeInstanceOf(Set);
    expect(set!.size).toBe(0);
  });
});

describe('getTenantPackageFeatureSet - 进程内副本', () => {
  it('同租户连续读取只回源一次；不同租户各自回源', async () => {
    arrangeFeatureLoad({ subscription: { status: 'active' }, features: ['wiki'] });
    arrangeFeatureLoad({ subscription: { status: 'active' }, features: ['drive'] });
    expect([...(await getTenantPackageFeatureSet(1))!]).toEqual(['wiki']);
    expect([...(await getTenantPackageFeatureSet(1))!]).toEqual(['wiki']);
    expect(dbMock.select).toHaveBeenCalledTimes(3);
    expect([...(await getTenantPackageFeatureSet(2))!]).toEqual(['drive']);
    expect(dbMock.select).toHaveBeenCalledTimes(6);
  });

  it('空集结果同样缓存，未订阅的租户不会反复回源', async () => {
    arrangeFeatureLoad({ subscription: null });
    expect((await getTenantPackageFeatureSet(1))!.size).toBe(0);
    expect((await getTenantPackageFeatureSet(1))!.size).toBe(0);
    expect(dbMock.select).toHaveBeenCalledTimes(2);
  });

  it('billing_subscriptions 回调按键失效对应租户副本', async () => {
    arrangeFeatureLoad({ subscription: { status: 'active' }, features: ['wiki'] });
    arrangeFeatureLoad({ subscription: { status: 'active' }, features: ['drive'] });
    await getTenantPackageFeatureSet(1);
    await getTenantPackageFeatureSet(2);

    arrangeFeatureLoad({ subscription: { status: 'active' }, features: ['ai'] });
    dispatchInvalidation({ topic: 'billing_subscriptions', key: '1' });

    expect([...(await getTenantPackageFeatureSet(1))!]).toEqual(['ai']);
    // 租户 2 的副本未受影响
    expect([...(await getTenantPackageFeatureSet(2))!]).toEqual(['drive']);
    expect(dbMock.select).toHaveBeenCalledTimes(9);
  });

  it('billing_plan_versions / billing_plan_version_features 广播 → 全部副本清空', async () => {
    arrangeFeatureLoad({ subscription: { status: 'active' }, features: ['wiki'] });
    expect((await getTenantPackageFeatureSet(1))!.size).toBe(1);

    arrangeFeatureLoad({ subscription: { status: 'active', planStatus: 'disabled' } });
    dispatchInvalidation({ topic: 'billing_plan_versions', key: '10' });
    expect((await getTenantPackageFeatureSet(1))!.size).toBe(0);

    arrangeFeatureLoad({ subscription: { status: 'active' }, features: ['wiki', 'drive'] });
    dispatchInvalidation({ topic: 'billing_plan_version_features', key: '10' });
    expect((await getTenantPackageFeatureSet(1))!.size).toBe(2);
    expect(dbMock.select).toHaveBeenCalledTimes(8);
  });

  it('resetTenantPackageFeatureCache 清空后重新回源', async () => {
    arrangeFeatureLoad({ subscription: { status: 'active' }, features: ['wiki'] });
    await getTenantPackageFeatureSet(1);
    resetTenantPackageFeatureCache();
    arrangeFeatureLoad({ subscription: { status: 'active' }, features: ['wiki'] });
    await getTenantPackageFeatureSet(1);
    expect(dbMock.select).toHaveBeenCalledTimes(6);
  });
});

describe('getTenantBillingStatus', () => {
  it('多租户关闭或平台级视角 → null（不查库）', async () => {
    configMock.multiTenantMode = false;
    expect(await getTenantBillingStatus(1)).toBeNull();
    configMock.multiTenantMode = true;
    expect(await getTenantBillingStatus(null)).toBeNull();
    expect(dbMock.select).not.toHaveBeenCalled();
  });

  it('返回最新订阅状态并缓存，失效后可重新读取', async () => {
    dbMock.select.mockReturnValueOnce(createChain([{ status: 'active' }]));
    expect(await getTenantBillingStatus(1)).toBe('active');
    expect(await getTenantBillingStatus(1)).toBe('active');
    expect(dbMock.select).toHaveBeenCalledTimes(1);

    dbMock.select.mockReturnValueOnce(createChain([{ status: 'suspended' }]));
    dispatchInvalidation({ topic: 'billing_subscriptions', key: '1' });
    expect(await getTenantBillingStatus(1)).toBe('suspended');
  });
});
