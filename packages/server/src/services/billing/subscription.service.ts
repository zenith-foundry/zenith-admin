import { and, desc, eq, sql } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import type { QueryOutputOf } from '@zenith/shared/core';
import {
  addBillingInterval,
  computeProration,
  periodAmount,
  type BillingPlanChangePreview,
  type BillingPlanChangeResult,
  type BillingSubscription,
  type BillingSubscriptionOverview,
  type CreateBillingSubscriptionInput,
} from '@zenith/shared/billing';
import { db } from '../../db';
import type { DbExecutor, DbTransaction } from '../../db/types';
import {
  billingAccounts,
  billingCreditLedger,
  billingPlans,
  billingPlanVersions,
  billingSubscriptionChanges,
  billingSubscriptions,
  tenants,
  type BillingSubscriptionRow,
} from '../../db/schema';
import { requireRow } from '../../lib/db-assert';
import { pickEntity } from '../../lib/entity-map';
import { buildListResult } from '../../lib/list-query';
import { buildWhere, keywordCondition, withPagination } from '../../lib/where-helpers';
import { currentUser } from '../../lib/context';
import { requireTenantScopeId } from '../../lib/tenant';
import { getSettings } from '../../lib/settings';
import { getTenantPackageFeatureSet, invalidateTenantEntitlements } from '../../lib/tenant-package';
import { formatDateTime, formatNullableDateTime } from '../../lib/datetime';
import { billingSubscriptionSchema, billingPlanChangePreviewSchema } from '@zenith/shared/billing';
import {
  findPlanPrice,
  getBillingPlanVersionEntity,
  getPlanVersionById,
  resolvePublishedPlanVersion,
} from './plan.service';
import { createInvoiceWithin } from './invoice.service';
import { getTenantUsage } from './usage.service';
import {
  activateSubscriptionPeriodWithin,
  getSubscriptionPeriodAmount,
  getSubscriptionRowById,
  getTenantSubscriptionRow,
} from './subscription-helpers';
import { billingSubscriptionContract } from '@zenith/shared/billing';

const SUPPORTED_STATUSES = new Set(['trialing', 'active', 'past_due']);

function currentTenantId(): number {
  const tenantId = requireTenantScopeId(currentUser());
  if (tenantId == null) throw new HTTPException(400, { message: '请选择租户视角后操作' });
  return tenantId;
}

export function mapSubscription(
  row: BillingSubscriptionRow,
  extra: {
    tenantName?: string | null;
    planName?: string | null;
    planCode?: string | null;
    planVersion?: number | null;
  } = {},
): BillingSubscription {
  return pickEntity(billingSubscriptionSchema, row, {
    tenantName: extra.tenantName ?? null,
    planName: extra.planName ?? null,
    planCode: extra.planCode ?? null,
    planVersion: extra.planVersion ?? null,
  });
}

export async function getSubscriptionEntity(id: number, executor: DbExecutor = db): Promise<BillingSubscription> {
  const [row] = await executor
    .select({
      sub: billingSubscriptions,
      tenantName: tenants.name,
      planName: billingPlans.name,
      planCode: billingPlans.code,
      planVersion: billingPlanVersions.version,
    })
    .from(billingSubscriptions)
    .innerJoin(tenants, eq(tenants.id, billingSubscriptions.tenantId))
    .innerJoin(billingPlans, eq(billingPlans.id, billingSubscriptions.planId))
    .innerJoin(billingPlanVersions, eq(billingPlanVersions.id, billingSubscriptions.planVersionId))
    .where(eq(billingSubscriptions.id, id))
    .limit(1);
  const record = requireRow(row, '订阅不存在');
  return mapSubscription(record.sub, {
    tenantName: record.tenantName,
    planName: record.planName,
    planCode: record.planCode,
    planVersion: record.planVersion,
  });
}

export async function listSubscriptions(q: QueryOutputOf<typeof billingSubscriptionContract.list>) {
  const { page, pageSize } = q;
  const keyword = keywordCondition(q.keyword, [tenants.name, tenants.code]);
  const where = buildWhere(keyword, q.status ? eq(billingSubscriptions.status, q.status) : undefined);
  const baseCount = db
    .select({ total: sql<number>`count(*)::int` })
    .from(billingSubscriptions)
    .innerJoin(tenants, eq(tenants.id, billingSubscriptions.tenantId))
    .where(where);
  return buildListResult({
    page,
    pageSize,
    count: async () => (await baseCount)[0]?.total ?? 0,
    rows: () =>
      withPagination(
        db
          .select({
            sub: billingSubscriptions,
            tenantName: tenants.name,
            planName: billingPlans.name,
            planCode: billingPlans.code,
            planVersion: billingPlanVersions.version,
          })
          .from(billingSubscriptions)
          .innerJoin(tenants, eq(tenants.id, billingSubscriptions.tenantId))
          .innerJoin(billingPlans, eq(billingPlans.id, billingSubscriptions.planId))
          .innerJoin(billingPlanVersions, eq(billingPlanVersions.id, billingSubscriptions.planVersionId))
          .where(where)
          .orderBy(desc(billingSubscriptions.id))
          .$dynamic(),
        page,
        pageSize,
      ),
    map: (record) =>
      mapSubscription(record.sub, {
        tenantName: record.tenantName,
        planName: record.planName,
        planCode: record.planCode,
        planVersion: record.planVersion,
      }),
  });
}

async function ensureBillingAccount(executor: DbExecutor, tenantId: number) {
  await executor
    .insert(billingAccounts)
    .values({ tenantId, currency: 'CNY', creditBalance: 0, trialUsed: false })
    .onConflictDoNothing();
  const [account] = await executor
    .select()
    .from(billingAccounts)
    .where(eq(billingAccounts.tenantId, tenantId))
    .limit(1);
  return requireRow(account, '计费账户初始化失败', 400);
}

export interface CreateSubscriptionInternalInput {
  tenantId: number;
  planCode?: string;
  planVersionId?: number;
  interval: 'month' | 'year';
  trialDays?: number;
  seats?: number;
  source: 'self_service' | 'admin_assign' | 'admin_comp';
  generateInvoice?: boolean;
  invoicePrefix?: string;
  invoiceDueDays?: number;
}

export async function createSubscriptionWithin(
  executor: DbExecutor,
  input: CreateSubscriptionInternalInput,
): Promise<{ subscription: BillingSubscriptionRow; invoiceId?: number }> {
  const [tenant] = await executor.select().from(tenants).where(eq(tenants.id, input.tenantId)).limit(1);
  requireRow(tenant, '租户不存在', 400);
  const existing = await getTenantSubscriptionRow(executor, input.tenantId);
  if (existing && ['trialing', 'active', 'past_due', 'suspended'].includes(existing.status)) {
    throw new HTTPException(409, { message: '该租户已有有效订阅，请使用套餐变更或续费操作' });
  }
  const resolved = await resolvePublishedPlanVersion(
    { planCode: input.planCode, planVersionId: input.planVersionId },
    executor,
  );
  const price = findPlanPrice(resolved, input.interval);
  const seats = input.seats ?? price.includedSeats;
  const account = await ensureBillingAccount(executor, input.tenantId);
  const now = new Date();
  const trialDays = input.trialDays ?? resolved.version.trialDays;
  const trialEligible = trialDays > 0 && !account.trialUsed && input.source !== 'admin_comp';
  const status = trialEligible ? 'trialing' : 'active';
  const trialEndsAt = trialEligible ? new Date(now.getTime() + trialDays * 86_400_000) : null;
  const currentPeriodStart = now;
  const currentPeriodEnd = trialEligible ? trialEndsAt! : addBillingInterval(now, input.interval);
  const [subscription] = await executor
    .insert(billingSubscriptions)
    .values({
      tenantId: input.tenantId,
      planId: resolved.plan.id,
      planVersionId: resolved.version.id,
      priceId: price.id,
      status,
      seats,
      currency: price.currency,
      interval: input.interval,
      autoRenew: true,
      startedAt: now,
      trialEndsAt,
      currentPeriodStart,
      currentPeriodEnd,
      source: input.source,
    })
    .returning();
  if (trialEligible) {
    await executor.update(billingAccounts).set({ trialUsed: true }).where(eq(billingAccounts.id, account.id));
  }
  let invoiceId: number | undefined;
  if (!trialEligible && input.generateInvoice) {
    const amount = periodAmount({ amount: price.amount }, seats, price.includedSeats, price.seatUnitAmount);
    const invoice = await createInvoiceWithin(executor, {
      tenantId: input.tenantId,
      subscriptionId: subscription.id,
      kind: 'subscription',
      currency: price.currency,
      subtotal: amount,
      totalAmount: amount,
      dueDays: input.invoiceDueDays,
      invoicePrefix: input.invoicePrefix,
      periodStart: currentPeriodStart,
      periodEnd: currentPeriodEnd,
      billingReason: `订阅首期：${resolved.plan.name}`,
      billingSnapshot: { planName: resolved.plan.name, planVersion: resolved.version.version, seats },
      items: [
        {
          itemType: 'plan_fee',
          description: `${resolved.plan.name}（${input.interval === 'month' ? '月付' : '年付'}）`,
          quantity: 1,
          unitPrice: amount,
          amount,
          periodStart: currentPeriodStart,
          periodEnd: currentPeriodEnd,
        },
      ],
    });
    invoiceId = invoice.id;
  }
  return { subscription, invoiceId };
}

export async function createSubscription(input: CreateBillingSubscriptionInput): Promise<BillingSubscription> {
  const settings = await getSettings('billing');
  const created = await db.transaction(async (tx) => {
    const result = await createSubscriptionWithin(tx, {
      tenantId: input.tenantId,
      planCode: input.planCode ?? (input.planVersionId ? undefined : settings.defaultTrialPlanCode),
      planVersionId: input.planVersionId,
      interval: input.interval,
      trialDays: input.trialDays,
      seats: input.seats,
      source: 'admin_assign',
      generateInvoice: false,
      invoicePrefix: settings.invoicePrefix,
      invoiceDueDays: settings.invoiceDueDays,
    });
    return result.subscription;
  });
  invalidateTenantEntitlements(input.tenantId);
  return getSubscriptionEntity(created.id);
}

export async function extendSubscription(id: number, days: number): Promise<BillingSubscription> {
  const tenantId = await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(billingSubscriptions)
      .where(eq(billingSubscriptions.id, id))
      .for('update')
      .limit(1);
    const subscription = requireRow(row, '订阅不存在');
    const now = new Date();
    const base =
      subscription.status === 'trialing'
        ? (subscription.trialEndsAt ?? subscription.currentPeriodEnd ?? now)
        : (subscription.currentPeriodEnd ?? now);
    const next = new Date(Math.max(base.getTime(), now.getTime()) + days * 86_400_000);
    await tx
      .update(billingSubscriptions)
      .set({
        status: subscription.status === 'trialing' ? 'trialing' : 'active',
        trialEndsAt: subscription.status === 'trialing' ? next : subscription.trialEndsAt,
        currentPeriodStart: subscription.currentPeriodStart ?? now,
        currentPeriodEnd: next,
        graceEndsAt: null,
        endedAt: null,
        cancelAtPeriodEnd: false,
        version: subscription.version + 1,
      })
      .where(eq(billingSubscriptions.id, id));
    return subscription.tenantId;
  });
  invalidateTenantEntitlements(tenantId);
  return getSubscriptionEntity(id);
}

export async function cancelSubscription(
  id: number,
  input: { immediate: boolean; reason?: string },
): Promise<BillingSubscription> {
  const tenantId = await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(billingSubscriptions)
      .where(eq(billingSubscriptions.id, id))
      .for('update')
      .limit(1);
    const subscription = requireRow(row, '订阅不存在');
    await tx
      .update(billingSubscriptions)
      .set(
        input.immediate
          ? {
              status: 'canceled',
              cancelAtPeriodEnd: true,
              endedAt: new Date(),
              remark: input.reason ?? subscription.remark,
              version: subscription.version + 1,
            }
          : { cancelAtPeriodEnd: true, remark: input.reason ?? subscription.remark, version: subscription.version + 1 },
      )
      .where(eq(billingSubscriptions.id, id));
    return subscription.tenantId;
  });
  invalidateTenantEntitlements(tenantId);
  return getSubscriptionEntity(id);
}

export async function reactivateSubscription(id: number): Promise<BillingSubscription> {
  const tenantId = await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(billingSubscriptions)
      .where(eq(billingSubscriptions.id, id))
      .for('update')
      .limit(1);
    const subscription = requireRow(row, '订阅不存在');
    const now = new Date();
    const expired = !subscription.currentPeriodEnd || subscription.currentPeriodEnd.getTime() <= now.getTime();
    const end = expired ? addBillingInterval(now, subscription.interval) : subscription.currentPeriodEnd!;
    await tx
      .update(billingSubscriptions)
      .set({
        status: 'active',
        endedAt: null,
        graceEndsAt: null,
        cancelAtPeriodEnd: false,
        currentPeriodStart: expired ? now : (subscription.currentPeriodStart ?? now),
        currentPeriodEnd: end,
        version: subscription.version + 1,
      })
      .where(eq(billingSubscriptions.id, id));
    return subscription.tenantId;
  });
  invalidateTenantEntitlements(tenantId);
  return getSubscriptionEntity(id);
}

export async function setSubscriptionStatus(id: number, status: 'active' | 'suspended'): Promise<BillingSubscription> {
  const tenantId = await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(billingSubscriptions)
      .where(eq(billingSubscriptions.id, id))
      .for('update')
      .limit(1);
    const subscription = requireRow(row, '订阅不存在');
    await tx
      .update(billingSubscriptions)
      .set({
        status,
        graceEndsAt: status === 'active' ? null : subscription.graceEndsAt,
        endedAt: status === 'active' ? null : subscription.endedAt,
        version: subscription.version + 1,
      })
      .where(eq(billingSubscriptions.id, id));
    return subscription.tenantId;
  });
  invalidateTenantEntitlements(tenantId);
  return getSubscriptionEntity(id);
}

export async function getSelfOverview(): Promise<BillingSubscriptionOverview> {
  const tenantId = currentTenantId();
  const subscription = await getTenantSubscriptionRow(db, tenantId);
  if (!subscription) {
    return { subscription: null, planVersion: null, features: [], usage: null };
  }
  const [entity, planVersion, featureSet, usage] = await Promise.all([
    getSubscriptionEntity(subscription.id),
    getBillingPlanVersionEntity(subscription.planVersionId),
    getTenantPackageFeatureSet(tenantId),
    getTenantUsage(tenantId),
  ]);
  return {
    subscription: entity,
    planVersion,
    features: featureSet === null ? (planVersion?.features ?? []) : [...featureSet],
    usage,
  };
}

interface ChangeQuoteInternal {
  preview: BillingPlanChangePreview;
  target: Awaited<ReturnType<typeof getPlanVersionById>>;
  targetPrice: Awaited<ReturnType<typeof findPlanPrice>>;
  targetSeats: number;
  netAmount: number;
}

async function buildChangeQuote(
  executor: DbExecutor,
  subscription: BillingSubscriptionRow,
  input: { planVersionId: number; interval?: 'month' | 'year'; seats?: number },
  now = new Date(),
): Promise<ChangeQuoteInternal> {
  const current = await getPlanVersionById(subscription.planVersionId, executor);
  const target = await getPlanVersionById(input.planVersionId, executor);
  if (target.plan.status !== 'enabled') throw new HTTPException(400, { message: '目标套餐已停用' });
  if (target.plan.visibility !== 'public') throw new HTTPException(400, { message: '目标套餐未公开，不支持自助变更' });
  if (target.version.status !== 'published') throw new HTTPException(400, { message: '目标套餐版本未发布' });
  const targetInterval = input.interval ?? subscription.interval;
  const targetPrice = findPlanPrice(target, targetInterval);
  const samePlan = target.plan.id === subscription.planId;
  const targetSeats = input.seats ?? (samePlan ? subscription.seats : targetPrice.includedSeats);
  if (
    target.version.id === subscription.planVersionId &&
    targetInterval === subscription.interval &&
    targetSeats === subscription.seats
  ) {
    throw new HTTPException(400, { message: '目标套餐与当前订阅相同' });
  }
  const currentAmount = await getSubscriptionPeriodAmount(executor, subscription);
  const targetAmount = periodAmount(
    { amount: targetPrice.amount },
    targetSeats,
    targetPrice.includedSeats,
    targetPrice.seatUnitAmount,
  );
  const trialing = subscription.status === 'trialing';
  const currentMonthly = current.prices.find((price) => price.interval === 'month')?.amount ?? 0;
  const targetMonthly = target.prices.find((price) => price.interval === 'month')?.amount ?? 0;
  const isUpgrade =
    !trialing &&
    targetInterval === subscription.interval &&
    (target.plan.tier > current.plan.tier ||
      (target.plan.tier === current.plan.tier && targetMonthly > currentMonthly));
  const effectiveMode: 'immediate' | 'period_end' = trialing || isUpgrade ? 'immediate' : 'period_end';
  const periodEnd = subscription.currentPeriodEnd ?? addBillingInterval(now, subscription.interval);
  let creditAmount = 0;
  let chargeAmount = 0;
  let netAmount = 0;
  let effectiveAt = now;
  if (trialing) {
    effectiveAt = now;
  } else if (effectiveMode === 'immediate') {
    const periodStart = subscription.currentPeriodStart ?? now;
    const quote = computeProration({
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
      now,
      oldPeriodAmount: currentAmount,
      newPeriodAmount: targetAmount,
    });
    creditAmount = quote.creditAmount;
    chargeAmount = quote.chargeAmount;
    netAmount = quote.netAmount;
    effectiveAt = now;
  } else {
    effectiveAt = periodEnd;
  }
  const preview = billingPlanChangePreviewSchema.parse({
    fromPlanName: current.plan.name,
    toPlanName: target.plan.name,
    fromPlanVersionId: subscription.planVersionId,
    toPlanVersionId: target.version.id,
    fromInterval: subscription.interval,
    toInterval: targetInterval,
    fromAmount: currentAmount,
    toAmount: targetAmount,
    creditAmount,
    chargeAmount,
    creditBalanceApplied: 0,
    amountDue: Math.max(0, netAmount),
    effectiveMode,
    effectiveAt: formatDateTime(effectiveAt),
    currentPeriodEnd: formatNullableDateTime(periodEnd),
    seats: targetSeats,
    changeType: isUpgrade || (trialing && target.plan.tier >= current.plan.tier) ? 'upgrade' : 'downgrade',
  });
  return { preview, target, targetPrice, targetSeats, netAmount };
}

export async function previewPlanChange(input: {
  planVersionId: number;
  interval?: 'month' | 'year';
  seats?: number;
}): Promise<BillingPlanChangePreview> {
  const tenantId = currentTenantId();
  const subscription = await getTenantSubscriptionRow(db, tenantId);
  const row = requireRow(subscription, '当前租户没有订阅');
  if (!SUPPORTED_STATUSES.has(row.status)) {
    throw new HTTPException(400, { message: '当前订阅状态不支持自助变更套餐，请先支付欠费账单' });
  }
  const quote = await buildChangeQuote(db, row, input);
  return quote.preview;
}

async function applyTargetToSubscription(
  tx: DbTransaction,
  subscription: BillingSubscriptionRow,
  target: ChangeQuoteInternal['target'],
  price: ChangeQuoteInternal['targetPrice'],
  seats: number,
): Promise<BillingSubscriptionRow> {
  const [updated] = await tx
    .update(billingSubscriptions)
    .set({
      planId: target.plan.id,
      planVersionId: target.version.id,
      priceId: price.id,
      interval: price.interval,
      seats,
      currency: price.currency,
      version: subscription.version + 1,
    })
    .where(eq(billingSubscriptions.id, subscription.id))
    .returning();
  return updated;
}

export async function changePlan(input: {
  planVersionId: number;
  interval?: 'month' | 'year';
  seats?: number;
}): Promise<BillingPlanChangeResult> {
  const tenantId = currentTenantId();
  const settings = await getSettings('billing');
  const result = await db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(billingSubscriptions)
      .where(eq(billingSubscriptions.tenantId, tenantId))
      .orderBy(desc(billingSubscriptions.id))
      .limit(1)
      .for('update');
    const subscription = requireRow(rows[0], '当前租户没有订阅');
    if (!SUPPORTED_STATUSES.has(subscription.status)) {
      throw new HTTPException(400, { message: '当前订阅状态不支持自助变更套餐，请先支付欠费账单' });
    }
    const [pendingChange] = await tx
      .select({ id: billingSubscriptionChanges.id })
      .from(billingSubscriptionChanges)
      .where(
        and(
          eq(billingSubscriptionChanges.subscriptionId, subscription.id),
          eq(billingSubscriptionChanges.status, 'pending'),
        ),
      )
      .limit(1);
    if (pendingChange) {
      throw new HTTPException(400, { message: '当前订阅存在待支付或待生效的套餐变更，请先处理后再操作' });
    }
    const now = new Date();
    const quote = await buildChangeQuote(tx, subscription, input, now);
    const { preview, target, targetPrice, targetSeats } = quote;
    const isImmediate = preview.effectiveMode === 'immediate';
    if (isImmediate && quote.netAmount <= 0) {
      const [change] = await tx
        .insert(billingSubscriptionChanges)
        .values({
          tenantId,
          subscriptionId: subscription.id,
          type: preview.changeType === 'upgrade' ? 'upgrade' : 'downgrade',
          fromPlanVersionId: subscription.planVersionId,
          toPlanVersionId: target.version.id,
          fromPriceId: subscription.priceId,
          toPriceId: targetPrice.id,
          fromSeats: subscription.seats,
          toSeats: targetSeats,
          fromInterval: subscription.interval,
          toInterval: targetPrice.interval,
          effectiveMode: 'immediate',
          effectiveAt: now,
          status: 'applied',
          appliedAt: now,
          quote: quote.preview as unknown as Record<string, unknown>,
        })
        .returning();
      const updated = await applyTargetToSubscription(tx, subscription, target, targetPrice, targetSeats);
      if (quote.netAmount < 0) {
        const account = await ensureBillingAccount(tx, tenantId);
        const nextBalance = account.creditBalance + Math.abs(quote.netAmount);
        await tx.update(billingAccounts).set({ creditBalance: nextBalance }).where(eq(billingAccounts.id, account.id));
        await tx.insert(billingCreditLedger).values({
          tenantId,
          currency: subscription.currency,
          amount: Math.abs(quote.netAmount),
          balanceAfter: nextBalance,
          type: 'proration_credit',
          refType: 'billing_change',
          refId: String(change.id),
        });
      }
      return {
        subscription: updated,
        invoice: null,
        effectiveMode: 'immediate' as const,
        effectiveAt: now,
      };
    }
    if (!isImmediate) {
      const [change] = await tx
        .insert(billingSubscriptionChanges)
        .values({
          tenantId,
          subscriptionId: subscription.id,
          type: preview.changeType === 'upgrade' ? 'upgrade' : 'downgrade',
          fromPlanVersionId: subscription.planVersionId,
          toPlanVersionId: target.version.id,
          fromPriceId: subscription.priceId,
          toPriceId: targetPrice.id,
          fromSeats: subscription.seats,
          toSeats: targetSeats,
          fromInterval: subscription.interval,
          toInterval: targetPrice.interval,
          effectiveMode: 'period_end',
          effectiveAt: preview.effectiveAt ? new Date(preview.effectiveAt) : (subscription.currentPeriodEnd ?? now),
          status: 'pending',
          quote: quote.preview as unknown as Record<string, unknown>,
        })
        .returning();
      return {
        subscription,
        invoice: null,
        effectiveMode: 'period_end' as const,
        effectiveAt: subscription.currentPeriodEnd ?? now,
        changeId: change.id,
      };
    }
    // Immediate upgrade with net amount > 0: create pending change + proration invoice; apply on payment.
    const [change] = await tx
      .insert(billingSubscriptionChanges)
      .values({
        tenantId,
        subscriptionId: subscription.id,
        type: 'upgrade',
        fromPlanVersionId: subscription.planVersionId,
        toPlanVersionId: target.version.id,
        fromPriceId: subscription.priceId,
        toPriceId: targetPrice.id,
        fromSeats: subscription.seats,
        toSeats: targetSeats,
        fromInterval: subscription.interval,
        toInterval: targetPrice.interval,
        effectiveMode: 'immediate',
        effectiveAt: now,
        status: 'pending',
        quote: quote.preview as unknown as Record<string, unknown>,
      })
      .returning();
    const amount = Math.max(0, quote.netAmount);
    const invoice = await createInvoiceWithin(tx, {
      tenantId,
      subscriptionId: subscription.id,
      changeId: change.id,
      kind: 'proration',
      currency: subscription.currency,
      subtotal: amount,
      totalAmount: amount,
      dueDays: settings.invoiceDueDays,
      invoicePrefix: settings.invoicePrefix,
      periodStart: now,
      periodEnd: subscription.currentPeriodEnd,
      billingReason: `升级套餐：${preview.fromPlanName} → ${preview.toPlanName}`,
      billingSnapshot: {
        changeId: change.id,
        preview,
        fromPlanVersionId: subscription.planVersionId,
        toPlanVersionId: target.version.id,
      },
      items: [
        {
          itemType: 'proration',
          description: `套餐升级补差：${preview.fromPlanName} → ${preview.toPlanName}`,
          quantity: 1,
          unitPrice: amount,
          amount,
          periodStart: now,
          periodEnd: subscription.currentPeriodEnd,
        },
      ],
    });
    await tx
      .update(billingSubscriptionChanges)
      .set({ invoiceId: invoice.id })
      .where(eq(billingSubscriptionChanges.id, change.id));
    return {
      subscription,
      invoice,
      effectiveMode: 'immediate' as const,
      effectiveAt: now,
    };
  });
  invalidateTenantEntitlements(tenantId);
  const subscriptionEntity = await getSubscriptionEntity(result.subscription.id);
  const invoiceSummary = result.invoice
    ? {
        id: result.invoice.id,
        invoiceNo: result.invoice.invoiceNo,
        status: result.invoice.status,
        amountDue: result.invoice.amountDue,
        totalAmount: result.invoice.totalAmount,
        kind: result.invoice.kind,
      }
    : null;
  return {
    subscription: subscriptionEntity,
    invoice: invoiceSummary,
    effectiveMode: result.effectiveMode,
    effectiveAt: formatDateTime(result.effectiveAt),
  };
}

export async function cancelMySubscription(reason?: string): Promise<BillingSubscription> {
  const tenantId = currentTenantId();
  const subscription = requireRow(await getTenantSubscriptionRow(db, tenantId), '当前租户没有订阅');
  const [updated] = await db
    .update(billingSubscriptions)
    .set({ cancelAtPeriodEnd: true, remark: reason ?? subscription.remark, version: subscription.version + 1 })
    .where(eq(billingSubscriptions.id, subscription.id))
    .returning();
  invalidateTenantEntitlements(tenantId);
  return getSubscriptionEntity(updated.id);
}

export async function resumeMySubscription(): Promise<BillingSubscription> {
  const tenantId = currentTenantId();
  const subscription = requireRow(await getTenantSubscriptionRow(db, tenantId), '当前租户没有订阅');
  const [updated] = await db
    .update(billingSubscriptions)
    .set({ cancelAtPeriodEnd: false, version: subscription.version + 1 })
    .where(eq(billingSubscriptions.id, subscription.id))
    .returning();
  invalidateTenantEntitlements(tenantId);
  return getSubscriptionEntity(updated.id);
}

export { getSubscriptionRowById, activateSubscriptionPeriodWithin };
