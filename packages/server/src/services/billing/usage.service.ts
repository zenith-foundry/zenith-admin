import { desc, eq, sql } from 'drizzle-orm';
import type { BillingUsage } from '@zenith/shared/billing';
import { db } from '../../db';
import type { DbExecutor } from '../../db/types';
import { billingPlanVersions, billingSubscriptions, users } from '../../db/schema';
import { getEffectiveTenantId, isPlatformAdmin } from '../../lib/tenant';
import { currentUser } from '../../lib/context';

export async function getTenantUsage(tenantId: number, executor: DbExecutor = db): Promise<BillingUsage> {
  const [subscription] = await executor
    .select({ seats: billingSubscriptions.seats, planVersionId: billingSubscriptions.planVersionId })
    .from(billingSubscriptions)
    .where(eq(billingSubscriptions.tenantId, tenantId))
    .orderBy(desc(billingSubscriptions.id))
    .limit(1);
  const usedRows = await executor
    .select({ count: sql<number>`count(*)::int` })
    .from(users)
    .where(eq(users.tenantId, tenantId));
  const used = usedRows[0]?.count ?? 0;
  let quotas: BillingUsage['quotas'] = null;
  if (subscription) {
    const [version] = await executor
      .select({ quotas: billingPlanVersions.quotas })
      .from(billingPlanVersions)
      .where(eq(billingPlanVersions.id, subscription.planVersionId))
      .limit(1);
    quotas = version?.quotas ?? null;
  }
  return {
    seats: {
      used,
      limit: subscription?.seats ?? null,
    },
    quotas,
  };
}

export async function getMyTenantUsage(): Promise<BillingUsage> {
  const user = currentUser();
  const tenantId = isPlatformAdmin(user) ? (getEffectiveTenantId(user) ?? null) : (user.tenantId ?? null);
  if (tenantId == null) {
    return { seats: { used: 0, limit: null }, quotas: null };
  }
  return getTenantUsage(tenantId);
}
