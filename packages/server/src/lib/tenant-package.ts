import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../db';
import type { DbExecutor } from '../db/types';
import { billingPlanVersionFeatures, billingPlanVersions, billingPlans, billingSubscriptions } from '../db/schema';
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

interface TenantEntitlements {
  features: ReadonlySet<string>;
  billingStatus: string | null;
}

const entitlements = new TtlCache<number, TenantEntitlements>(FEATURE_SET_CACHE_TTL_MS, {
  staleWhileRevalidate: false,
});

export function resetTenantPackageFeatureCache(): void {
  entitlements.clear();
}

export function invalidateTenantEntitlements(tenantId?: number): void {
  if (tenantId == null) entitlements.clear();
  else entitlements.delete(tenantId);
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

async function loadEntitlements(tenantId: number, executor: DbExecutor): Promise<TenantEntitlements> {
  const rows = await executor
    .select({
      status: billingSubscriptions.status,
      planStatus: billingPlans.status,
      featureKey: billingPlanVersionFeatures.featureKey,
    })
    .from(billingSubscriptions)
    .leftJoin(billingPlans, eq(billingPlans.id, billingSubscriptions.planId))
    .leftJoin(billingPlanVersions, eq(billingPlanVersions.id, billingSubscriptions.planVersionId))
    .leftJoin(billingPlanVersionFeatures, eq(billingPlanVersionFeatures.planVersionId, billingPlanVersions.id))
    .where(
      and(
        eq(billingSubscriptions.tenantId, tenantId),
        sql`${billingSubscriptions.id} = (
      select max(latest.id) from billing_subscriptions latest where latest.tenant_id = ${tenantId}
    )`,
      ),
    );
  const subscription = rows[0];
  const active =
    subscription?.planStatus === 'enabled' &&
    ACTIVE_ENTITLEMENT_STATUSES.some((status) => status === subscription.status);
  return {
    billingStatus: subscription?.status ?? null,
    features: new Set(active ? rows.flatMap(({ featureKey }) => (featureKey === null ? [] : [featureKey])) : []),
  };
}

function readEntitlements(tenantId: number, executor?: DbExecutor) {
  return executor
    ? loadEntitlements(tenantId, executor)
    : entitlements.get(tenantId, () => loadEntitlements(tenantId, db));
}

/** 多租户关闭、无租户或平台视角时返回 null（不限制）。 */
export async function getTenantPackageFeatureSet(
  tenantId: number | null | undefined,
  executor?: DbExecutor,
): Promise<ReadonlySet<string> | null> {
  if (!config.multiTenantMode || tenantId == null) return null;
  return (await readEntitlements(tenantId, executor)).features;
}

export async function getTenantBillingStatus(
  tenantId: number | null | undefined,
  executor?: DbExecutor,
): Promise<string | null> {
  if (!config.multiTenantMode || tenantId == null) return null;
  return (await readEntitlements(tenantId, executor)).billingStatus;
}

export { inArray, ACTIVE_ENTITLEMENT_STATUSES };
