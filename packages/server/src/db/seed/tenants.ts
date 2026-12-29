import {
  billingAccounts,
  billingPlanPrices,
  billingPlanVersionFeatures,
  billingPlanVersions,
  billingPlans,
  billingSubscriptions,
  tenants,
} from '../schema';
import { sql } from 'drizzle-orm';
import logger from '../../lib/logger';
import { SEED_BILLING_PLANS, SEED_TENANTS, SEED_TENANT_SUBSCRIPTIONS } from '@zenith/shared/seed';
import { addBillingInterval } from '@zenith/shared/billing';
import type { SeedContext } from './context';

export async function seedTenants(ctx: SeedContext): Promise<void> {
  const { db } = ctx;

  // 租户示例数据
  await db
    .insert(tenants)
    .overridingSystemValue()
    .values(
      SEED_TENANTS.map(({ id, name, code, logo, contactName, contactPhone, status, remark }) => ({
        id,
        name,
        code,
        logo,
        contactName,
        contactPhone,
        status,
        remark,
      })),
    )
    .onConflictDoNothing();
  await db.execute(sql`SELECT setval('tenants_id_seq', GREATEST((SELECT MAX(id) FROM tenants), 1))`);
  logger.info('  ✓ Tenants seeded (onConflictDoNothing)');

  // 计费套餐、版本、功能与价格
  const now = new Date();
  for (const plan of SEED_BILLING_PLANS) {
    await db
      .insert(billingPlans)
      .overridingSystemValue()
      .values({
        id: plan.id,
        code: plan.code,
        name: plan.name,
        description: plan.description,
        tier: plan.tier,
        visibility: plan.visibility,
        status: 'enabled',
        sort: plan.id,
      })
      .onConflictDoNothing();
    const [version] = await db
      .insert(billingPlanVersions)
      .values({
        planId: plan.id,
        version: 1,
        status: 'published',
        trialDays: plan.trialDays,
        quotas: plan.quotas,
        publishedAt: now,
      })
      .onConflictDoNothing()
      .returning();
    let versionId = version?.id;
    if (!versionId) {
      const [existingVersion] = await db
        .select({ id: billingPlanVersions.id })
        .from(billingPlanVersions)
        .where(sql`${billingPlanVersions.planId} = ${plan.id} AND ${billingPlanVersions.version} = 1`)
        .limit(1);
      versionId = existingVersion?.id;
    }
    if (!versionId) continue;
    if (plan.features.length > 0) {
      await db
        .insert(billingPlanVersionFeatures)
        .values(plan.features.map((featureKey) => ({ planVersionId: versionId!, featureKey })))
        .onConflictDoNothing();
    }
    await db
      .insert(billingPlanPrices)
      .values(
        plan.prices.map((price) => ({
          planVersionId: versionId!,
          currency: 'CNY',
          interval: price.interval,
          amount: price.amount,
          includedSeats: price.includedSeats,
          seatUnitAmount: price.seatUnitAmount,
          status: 'enabled' as const,
        })),
      )
      .onConflictDoNothing();
  }
  logger.info('  ✓ Billing plans seeded (onConflictDoNothing)');

  // 演示租户订阅（一次性创建有效订阅与计费账户）
  for (const demo of SEED_TENANT_SUBSCRIPTIONS) {
    const plan = SEED_BILLING_PLANS.find((item) => item.code === demo.planCode);
    if (!plan) continue;
    await db.insert(billingAccounts).values({ tenantId: demo.tenantId }).onConflictDoNothing();
    const [subscription] = await db
      .select({ id: billingSubscriptions.id })
      .from(billingSubscriptions)
      .where(
        sql`${billingSubscriptions.tenantId} = ${demo.tenantId} AND ${billingSubscriptions.status} in ('trialing', 'active', 'past_due', 'suspended')`,
      )
      .limit(1);
    if (subscription) continue;
    const [planRow] = await db
      .select({ id: billingPlans.id })
      .from(billingPlans)
      .where(sql`${billingPlans.code} = ${demo.planCode}`)
      .limit(1);
    if (!planRow) continue;
    const [version] = await db
      .select({ id: billingPlanVersions.id })
      .from(billingPlanVersions)
      .where(sql`${billingPlanVersions.planId} = ${planRow.id} AND ${billingPlanVersions.status} = 'published'`)
      .limit(1);
    if (!version) continue;
    const price = plan.prices.find((item) => item.interval === demo.interval);
    if (!price) continue;
    const [priceRow] = await db
      .select({ id: billingPlanPrices.id })
      .from(billingPlanPrices)
      .where(
        sql`${billingPlanPrices.planVersionId} = ${version.id} AND ${billingPlanPrices.interval} = ${demo.interval}`,
      )
      .limit(1);
    if (!priceRow) continue;
    const periodStart = now;
    const periodEnd = addBillingInterval(periodStart, demo.interval);
    await db.insert(billingSubscriptions).values({
      tenantId: demo.tenantId,
      planId: planRow.id,
      planVersionId: version.id,
      priceId: priceRow.id,
      status: 'active',
      seats: price.includedSeats,
      currency: 'CNY',
      interval: demo.interval,
      autoRenew: true,
      startedAt: now,
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
      source: 'admin_assign',
    });
  }
  logger.info('  ✓ Demo tenant subscriptions seeded (onConflictDoNothing)');
}
