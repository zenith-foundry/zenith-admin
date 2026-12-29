import { and, eq, lte, sql } from 'drizzle-orm';
import { addBillingInterval } from '@zenith/shared/billing';
import { db } from '../../db';
import { billingPlans, billingSubscriptionChanges, billingSubscriptions } from '../../db/schema';
import { getSettings } from '../../lib/settings';
import { invalidateTenantEntitlements } from '../../lib/tenant-package';
import { applyPendingChangeWithin, getSubscriptionPeriodAmount } from './subscription-helpers';
import { createInvoiceWithin } from './invoice.service';

const DAY_MS = 86_400_000;

export async function runBillingCycle(): Promise<string> {
  const settings = await getSettings('billing');
  const now = new Date();
  let invoices = 0;
  let suspended = 0;
  let expired = 0;
  let changed = 0;

  // 1) Apply due period-end changes (downgrade / interval change / quantity decrease)
  const dueChanges = await db
    .select({ id: billingSubscriptionChanges.id, subscriptionId: billingSubscriptionChanges.subscriptionId })
    .from(billingSubscriptionChanges)
    .where(
      and(
        eq(billingSubscriptionChanges.status, 'pending'),
        eq(billingSubscriptionChanges.effectiveMode, 'period_end'),
        lte(billingSubscriptionChanges.effectiveAt, now),
      ),
    );
  for (const change of dueChanges) {
    await db.transaction(async (tx) => {
      await applyPendingChangeWithin(tx, change.id);
    });
    changed += 1;
  }

  // 2) Process active/trialing subscriptions whose period/trial ended
  const dueSubscriptions = await db
    .select({ id: billingSubscriptions.id })
    .from(billingSubscriptions)
    .where(and(eq(billingSubscriptions.status, 'active'), lte(billingSubscriptions.currentPeriodEnd, now)));
  const trialDue = await db
    .select({ id: billingSubscriptions.id })
    .from(billingSubscriptions)
    .where(and(eq(billingSubscriptions.status, 'trialing'), lte(billingSubscriptions.trialEndsAt, now)));

  for (const { id } of [...dueSubscriptions, ...trialDue]) {
    const outcome = await db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(billingSubscriptions)
        .where(eq(billingSubscriptions.id, id))
        .for('update')
        .limit(1);
      if (!row) return 'skip';
      const currentNow = new Date();
      if (row.status === 'trialing') {
        if (!row.trialEndsAt || row.trialEndsAt > currentNow) return 'skip';
        const periodStart = currentNow;
        const periodEnd = addBillingInterval(periodStart, row.interval);
        const amount = await getSubscriptionPeriodAmount(tx, row);
        const [plan] = await tx
          .select({ name: billingPlans.name })
          .from(billingPlans)
          .where(eq(billingPlans.id, row.planId))
          .limit(1);
        await createInvoiceWithin(tx, {
          tenantId: row.tenantId,
          subscriptionId: row.id,
          kind: 'subscription',
          currency: row.currency,
          subtotal: amount,
          totalAmount: amount,
          dueDays: settings.invoiceDueDays,
          invoicePrefix: settings.invoicePrefix,
          periodStart,
          periodEnd,
          billingReason: `试用转正首期：${plan?.name ?? '订阅'}`,
          billingSnapshot: { planName: plan?.name ?? null, seats: row.seats, reason: 'trial_end' },
          items: [
            {
              itemType: 'plan_fee',
              description: `${plan?.name ?? '订阅'}（${row.interval === 'month' ? '月付' : '年付'}）`,
              quantity: 1,
              unitPrice: amount,
              amount,
              periodStart,
              periodEnd,
            },
          ],
        });
        await tx
          .update(billingSubscriptions)
          .set({
            status: 'past_due',
            currentPeriodStart: periodStart,
            currentPeriodEnd: periodEnd,
            graceEndsAt: new Date(currentNow.getTime() + settings.graceDays * DAY_MS),
            version: row.version + 1,
          })
          .where(eq(billingSubscriptions.id, row.id));
        return 'invoice';
      }
      if (row.status === 'active') {
        if (!row.currentPeriodEnd || row.currentPeriodEnd > currentNow) return 'skip';
        if (row.cancelAtPeriodEnd || !row.autoRenew) {
          await tx
            .update(billingSubscriptions)
            .set({ status: 'expired', endedAt: currentNow, version: row.version + 1 })
            .where(eq(billingSubscriptions.id, row.id));
          return 'expired';
        }
        const periodStart = row.currentPeriodEnd;
        const periodEnd = addBillingInterval(periodStart, row.interval);
        const amount = await getSubscriptionPeriodAmount(tx, row);
        const [plan] = await tx
          .select({ name: billingPlans.name })
          .from(billingPlans)
          .where(eq(billingPlans.id, row.planId))
          .limit(1);
        await createInvoiceWithin(tx, {
          tenantId: row.tenantId,
          subscriptionId: row.id,
          kind: 'renewal',
          currency: row.currency,
          subtotal: amount,
          totalAmount: amount,
          dueDays: settings.invoiceDueDays,
          invoicePrefix: settings.invoicePrefix,
          periodStart,
          periodEnd,
          billingReason: `订阅续费：${plan?.name ?? '订阅'}`,
          billingSnapshot: { planName: plan?.name ?? null, seats: row.seats, reason: 'renewal' },
          items: [
            {
              itemType: 'plan_fee',
              description: `${plan?.name ?? '订阅'}续费（${row.interval === 'month' ? '月付' : '年付'}）`,
              quantity: 1,
              unitPrice: amount,
              amount,
              periodStart,
              periodEnd,
            },
          ],
        });
        await tx
          .update(billingSubscriptions)
          .set({
            status: 'past_due',
            currentPeriodStart: periodStart,
            currentPeriodEnd: periodEnd,
            graceEndsAt: new Date(currentNow.getTime() + settings.graceDays * DAY_MS),
            version: row.version + 1,
          })
          .where(eq(billingSubscriptions.id, row.id));
        return 'invoice';
      }
      return 'skip';
    });
    if (outcome === 'invoice') {
      invoices += 1;
      invalidateTenantEntitlements();
    } else if (outcome === 'expired') {
      expired += 1;
      invalidateTenantEntitlements();
    }
  }

  // 3) Suspend past_due subscriptions whose grace period ended
  if (settings.autoSuspend) {
    const pastDue = await db
      .select({ id: billingSubscriptions.id, tenantId: billingSubscriptions.tenantId })
      .from(billingSubscriptions)
      .where(and(eq(billingSubscriptions.status, 'past_due'), lte(billingSubscriptions.graceEndsAt, now)));
    for (const row of pastDue) {
      const [updated] = await db
        .update(billingSubscriptions)
        .set({ status: 'suspended', version: sql`${billingSubscriptions.version} + 1` })
        .where(and(eq(billingSubscriptions.id, row.id), eq(billingSubscriptions.status, 'past_due')))
        .returning({ id: billingSubscriptions.id });
      if (updated) {
        suspended += 1;
        invalidateTenantEntitlements(row.tenantId);
      }
    }
  }

  return `计费巡检完成：生成账单 ${invoices} 张，周期变更 ${changed} 个，停服 ${suspended} 个，到期 ${expired} 个`;
}
