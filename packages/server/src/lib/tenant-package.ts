import { desc, eq, inArray } from 'drizzle-orm';
import { db } from '../db';
import type { DbExecutor } from '../db/types';
import {
  billingPlanVersionFeatures,
  billingPlanVersions,
  billingPlans,
  billingSubscriptions,
  tenants,
} from '../db/schema';
import { config } from '../config';
import { TtlCache } from './ttl-cache';
import { onInvalidate, onInvalidationReset } from './invalidation-bus';

/**
 * 租户订阅功能集的进程内副本（tenantId → 功能集 / null）。
 *
 * 数据源为租户有效订阅绑定的套餐版本功能：
 * - 生效状态：trialing / active / past_due（宽限期功能保持开启）
 * - suspended / expired / canceled 或无订阅：返回空集（fail-closed）
 * - 多租户关闭或 tenantId 为空：null 表示不限制
 *
 * 失效以 tenants / billing_subscriptions / billing_plan_versions /
 * billing_plan_version_features 的失效广播为准，TTL 只是兜底。
 */
const FEATURE_SET_CACHE_TTL_MS = 60_000;
const ACTIVE_ENTITLEMENT_STATUSES = ['trialing', 'active', 'past_due'] as const;

const featureSets = new TtlCache<number, ReadonlySet<string> | null>(FEATURE_SET_CACHE_TTL_MS, {
  staleWhileRevalidate: false,
});

const billingStatuses = new TtlCache<number, string | null>(FEATURE_SET_CACHE_TTL_MS, {
  staleWhileRevalidate: false,
});

/** 清空全部套餐功能集副本（监听重建 / 测试） */
export function resetTenantPackageFeatureCache(): void {
  featureSets.clear();
  billingStatuses.clear();
}

export function invalidateTenantEntitlements(tenantId?: number): void {
  if (tenantId == null) {
    featureSets.clear();
    billingStatuses.clear();
    return;
  }
  featureSets.delete(tenantId);
  billingStatuses.delete(tenantId);
}

onInvalidate('tenants', (message) => {
  const tenantId = Number(message.key);
  if (Number.isInteger(tenantId) && tenantId > 0) invalidateTenantEntitlements(tenantId);
  else resetTenantPackageFeatureCache();
});
onInvalidate('billing_subscriptions', (message) => {
  const tenantId = Number(message.key);
  if (Number.isInteger(tenantId) && tenantId > 0) invalidateTenantEntitlements(tenantId);
  else resetTenantPackageFeatureCache();
});
onInvalidate('billing_plans', resetTenantPackageFeatureCache);
onInvalidate('billing_plan_versions', resetTenantPackageFeatureCache);
onInvalidate('billing_plan_version_features', resetTenantPackageFeatureCache);
onInvalidationReset(resetTenantPackageFeatureCache);

async function loadFeatureSet(tenantId: number, executor: DbExecutor = db): Promise<ReadonlySet<string> | null> {
  const [tenant] = await executor.select({ id: tenants.id }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  if (!tenant) return new Set();

  const [subscription] = await executor
    .select({
      status: billingSubscriptions.status,
      planVersionId: billingSubscriptions.planVersionId,
      planStatus: billingPlans.status,
      versionStatus: billingPlanVersions.status,
    })
    .from(billingSubscriptions)
    .innerJoin(billingPlanVersions, eq(billingPlanVersions.id, billingSubscriptions.planVersionId))
    .innerJoin(billingPlans, eq(billingPlans.id, billingSubscriptions.planId))
    .where(eq(billingSubscriptions.tenantId, tenantId))
    .orderBy(desc(billingSubscriptions.id))
    .limit(1);
  if (!subscription) return new Set();
  if (
    subscription.planStatus === 'disabled' ||
    (subscription.status !== 'trialing' && subscription.status !== 'active' && subscription.status !== 'past_due')
  ) {
    return new Set();
  }
  const rows = await executor
    .select({ featureKey: billingPlanVersionFeatures.featureKey })
    .from(billingPlanVersionFeatures)
    .where(eq(billingPlanVersionFeatures.planVersionId, subscription.planVersionId));
  return new Set(rows.map((row) => row.featureKey));
}

/**
 * 返回指定租户「套餐功能集」。
 * 返回 null 表示不限制（单租户模式 / tenantId 为空 / 平台级视角）。
 */
export async function getTenantPackageFeatureSet(
  tenantId: number | null | undefined,
  executor?: DbExecutor,
): Promise<ReadonlySet<string> | null> {
  if (!config.multiTenantMode) return null;
  if (tenantId == null) return null;
  if (executor) return loadFeatureSet(tenantId, executor);
  return featureSets.get(tenantId, () => loadFeatureSet(tenantId));
}

/** 租户当前订阅状态；无订阅或单租户/平台视角返回 null。 */
export async function getTenantBillingStatus(
  tenantId: number | null | undefined,
  executor?: DbExecutor,
): Promise<string | null> {
  if (!config.multiTenantMode || tenantId == null) return null;
  if (executor) {
    const [row] = await executor
      .select({ status: billingSubscriptions.status })
      .from(billingSubscriptions)
      .where(eq(billingSubscriptions.tenantId, tenantId))
      .orderBy(desc(billingSubscriptions.id))
      .limit(1);
    return row?.status ?? null;
  }
  return billingStatuses.get(tenantId, async () => {
    const [row] = await db
      .select({ status: billingSubscriptions.status })
      .from(billingSubscriptions)
      .where(eq(billingSubscriptions.tenantId, tenantId))
      .orderBy(desc(billingSubscriptions.id))
      .limit(1);
    return row?.status ?? null;
  });
}

export { inArray, ACTIVE_ENTITLEMENT_STATUSES };
