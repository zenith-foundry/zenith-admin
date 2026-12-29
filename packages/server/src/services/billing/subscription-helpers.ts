import { desc, eq } from 'drizzle-orm';
import {
  billingPlanPrices,
  billingPlanVersions,
  billingPlans,
  billingSubscriptionChanges,
  billingSubscriptions,
  type BillingInvoiceRow,
  type BillingSubscriptionRow,
} from '../../db/schema';
import type { DbExecutor, DbTransaction } from '../../db/types';
import { addBillingInterval, periodAmount } from '@zenith/shared/billing';
import { requireRow } from '../../lib/db-assert';
import { invalidateTenantEntitlements } from '../../lib/tenant-package';

export async function getTenantSubscriptionRow(
  executor: DbExecutor,
  tenantId: number,
): Promise<BillingSubscriptionRow | undefined> {
  const rows = await executor
    .select()
    .from(billingSubscriptions)
    .where(eq(billingSubscriptions.tenantId, tenantId))
    .orderBy(desc(billingSubscriptions.id))
    .limit(1);
  return rows[0];
}

export async function getSubscriptionRowById(executor: DbExecutor, id: number): Promise<BillingSubscriptionRow> {
  const [row] = await executor.select().from(billingSubscriptions).where(eq(billingSubscriptions.id, id)).limit(1);
  return requireRow(row, '订阅不存在');
}

export async function getSubscriptionPeriodAmount(
  executor: DbExecutor,
  subscription: Pick<BillingSubscriptionRow, 'priceId' | 'seats' | 'interval' | 'currency'>,
): Promise<number> {
  const [price] = await executor
    .select()
    .from(billingPlanPrices)
    .where(eq(billingPlanPrices.id, subscription.priceId))
    .limit(1);
  const priceRow = requireRow(price, '订阅价格不存在', 400);
  return periodAmount({ amount: priceRow.amount }, subscription.seats, priceRow.includedSeats, priceRow.seatUnitAmount);
}

/** 支付/续期账单后把订阅推进到指定账期并恢复 active。 */
export async function activateSubscriptionPeriodWithin(
  tx: DbTransaction,
  subscriptionId: number,
  period: { start: Date; end: Date },
): Promise<BillingSubscriptionRow> {
  const [row] = await tx
    .select()
    .from(billingSubscriptions)
    .where(eq(billingSubscriptions.id, subscriptionId))
    .for('update')
    .limit(1);
  const subscription = requireRow(row, '订阅不存在');
  const [updated] = await tx
    .update(billingSubscriptions)
    .set({
      status: 'active',
      currentPeriodStart: period.start,
      currentPeriodEnd: period.end,
      graceEndsAt: null,
      trialEndsAt: subscription.status === 'trialing' ? subscription.trialEndsAt : subscription.trialEndsAt,
      version: subscription.version + 1,
    })
    .where(eq(billingSubscriptions.id, subscriptionId))
    .returning();
  return updated;
}

export async function applyPendingChangeWithin(tx: DbTransaction, changeId: number): Promise<void> {
  const [change] = await tx
    .select()
    .from(billingSubscriptionChanges)
    .where(eq(billingSubscriptionChanges.id, changeId))
    .for('update')
    .limit(1);
  if (!change || change.status !== 'pending') return;
  const subscription = await getSubscriptionRowById(tx, change.subscriptionId);
  const [targetVersion] = await tx
    .select()
    .from(billingPlanVersions)
    .where(eq(billingPlanVersions.id, change.toPlanVersionId!))
    .limit(1);
  const version = requireRow(targetVersion, '目标套餐版本不存在', 400);
  const [targetPrice] = await tx
    .select()
    .from(billingPlanPrices)
    .where(eq(billingPlanPrices.id, change.toPriceId!))
    .limit(1);
  const price = requireRow(targetPrice, '目标套餐价格不存在', 400);
  const [targetPlan] = await tx.select().from(billingPlans).where(eq(billingPlans.id, version.planId)).limit(1);
  const plan = requireRow(targetPlan, '目标套餐不存在', 400);
  await tx
    .update(billingSubscriptions)
    .set({
      planId: plan.id,
      planVersionId: version.id,
      priceId: price.id,
      interval: price.interval,
      seats: change.toSeats ?? subscription.seats,
      currency: price.currency,
      version: subscription.version + 1,
    })
    .where(eq(billingSubscriptions.id, subscription.id));
  await tx
    .update(billingSubscriptionChanges)
    .set({ status: 'applied', appliedAt: new Date() })
    .where(eq(billingSubscriptionChanges.id, changeId));
  invalidateTenantEntitlements(subscription.tenantId);
}

/** 账单核销后推进订阅或应用套餐变更（与支付结算同事务，幂等）。 */
export async function settleSubscriptionForPaidInvoiceWithin(
  tx: DbTransaction,
  invoice: BillingInvoiceRow,
): Promise<void> {
  if (invoice.changeId != null) {
    await applyPendingChangeWithin(tx, invoice.changeId);
  }
  if (invoice.subscriptionId != null && (invoice.kind === 'subscription' || invoice.kind === 'renewal')) {
    const periodStart = invoice.periodStart ?? new Date();
    const periodEnd = invoice.periodEnd ?? addBillingInterval(periodStart, 'month');
    await activateSubscriptionPeriodWithin(tx, invoice.subscriptionId, { start: periodStart, end: periodEnd });
  }
  invalidateTenantEntitlements(invoice.tenantId);
}
