import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { randomInt } from 'node:crypto';
import type { QueryOutputOf } from '@zenith/shared/core';
import {
  billingInvoiceContract,
  billingSelfContract,
  billingInvoiceItemSchema,
  billingInvoiceSchema,
  BILLING_SAAS_INVOICE_BIZ_TYPE,
  type BillingInvoice,
  type BillingInvoiceItem,
  type BillingPayInvoiceResult,
} from '@zenith/shared/billing';
import type { PaymentCashierMethod } from '@zenith/shared/payment';
import { db } from '../../db';
import type { DbExecutor, DbTransaction } from '../../db/types';
import { withDbScope } from '../../db/scope';
import {
  billingInvoiceItems,
  billingInvoices,
  billingSubscriptionChanges,
  paymentApps,
  tenants,
  type BillingInvoiceItemRow,
  type BillingInvoiceRow,
} from '../../db/schema';
import { requireRow } from '../../lib/db-assert';
import { pickEntity } from '../../lib/entity-map';
import { buildListResult } from '../../lib/list-query';
import { buildWhere, keywordCondition, withPagination } from '../../lib/where-helpers';
import { formatDateTime } from '../../lib/datetime';
import { currentUser } from '../../lib/context';
import { requireTenantScopeId } from '../../lib/tenant';
import { getSettings } from '../../lib/settings';
import { createPayment } from '../payment/payment.service';
import { settleSubscriptionForPaidInvoiceWithin } from './subscription-helpers';
import { invalidateTenantEntitlements } from '../../lib/tenant-package';

function generateInvoiceNo(prefix = 'INV'): string {
  const now = new Date();
  const date = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(now.getUTCDate()).padStart(2, '0')}`;
  return `${prefix}-${date}-${Date.now().toString(36).toUpperCase()}${randomInt(100, 999)}`;
}

function mapItem(row: BillingInvoiceItemRow): BillingInvoiceItem {
  return pickEntity(billingInvoiceItemSchemaLocal, row, {
    periodStart: row.periodStart ? formatDateTime(row.periodStart) : null,
    periodEnd: row.periodEnd ? formatDateTime(row.periodEnd) : null,
    metric: row.metric ?? null,
  });
}

const billingInvoiceItemSchemaLocal = billingInvoiceItemSchema;
const billingInvoiceSchemaLocal = billingInvoiceSchema;

export function mapInvoice(
  row: BillingInvoiceRow,
  opts: { tenantName?: string | null; items?: BillingInvoiceItemRow[] } = {},
): BillingInvoice {
  return pickEntity(billingInvoiceSchemaLocal, row, {
    tenantName: opts.tenantName ?? null,
    billingSnapshot: (row.billingSnapshot ?? null) as Record<string, unknown> | null,
    items: opts.items ? opts.items.map(mapItem) : undefined,
  });
}

export interface CreateInvoiceInput {
  tenantId: number;
  subscriptionId?: number | null;
  changeId?: number | null;
  kind: 'subscription' | 'renewal' | 'proration' | 'overage' | 'manual' | 'credit_note';
  currency: string;
  subtotal: number;
  discountAmount?: number;
  taxAmount?: number;
  totalAmount: number;
  dueDays?: number;
  invoicePrefix?: string;
  periodStart?: Date | null;
  periodEnd?: Date | null;
  billingReason?: string | null;
  billingSnapshot?: Record<string, unknown> | null;
  items: Array<{
    itemType: string;
    description: string;
    quantity: number;
    unitPrice: number;
    amount: number;
    periodStart?: Date | null;
    periodEnd?: Date | null;
    metric?: string | null;
  }>;
}

export async function createInvoiceWithin(executor: DbExecutor, input: CreateInvoiceInput): Promise<BillingInvoiceRow> {
  const now = new Date();
  const dueDays = input.dueDays ?? 7;
  const dueAt = new Date(now.getTime() + dueDays * 86_400_000);
  const total = input.totalAmount;
  const [invoice] = await executor
    .insert(billingInvoices)
    .values({
      tenantId: input.tenantId,
      invoiceNo: generateInvoiceNo(input.invoicePrefix ?? 'INV'),
      subscriptionId: input.subscriptionId ?? null,
      changeId: input.changeId ?? null,
      kind: input.kind,
      status: 'open',
      currency: input.currency,
      subtotal: input.subtotal,
      discountAmount: input.discountAmount ?? 0,
      taxAmount: input.taxAmount ?? 0,
      totalAmount: total,
      amountPaid: 0,
      amountDue: total,
      dueAt,
      issuedAt: now,
      periodStart: input.periodStart ?? null,
      periodEnd: input.periodEnd ?? null,
      billingReason: input.billingReason ?? null,
      billingSnapshot: input.billingSnapshot ?? null,
    })
    .returning();
  if (input.items.length > 0) {
    await executor.insert(billingInvoiceItems).values(
      input.items.map((item) => ({
        tenantId: input.tenantId,
        invoiceId: invoice.id,
        itemType: item.itemType,
        description: item.description,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        amount: item.amount,
        periodStart: item.periodStart ?? null,
        periodEnd: item.periodEnd ?? null,
        metric: item.metric ?? null,
      })),
    );
  }
  return invoice;
}

export async function listInvoices(q: QueryOutputOf<typeof billingInvoiceContract.list>) {
  const { page, pageSize } = q;
  const keyword = keywordCondition(q.keyword, [billingInvoices.invoiceNo, tenants.name]);
  const where = buildWhere(
    keyword,
    q.status ? eq(billingInvoices.status, q.status) : undefined,
    q.kind ? eq(billingInvoices.kind, q.kind) : undefined,
  );
  const baseCount = db
    .select({ total: sql<number>`count(*)::int` })
    .from(billingInvoices)
    .leftJoin(tenants, eq(tenants.id, billingInvoices.tenantId))
    .where(where);
  return buildListResult({
    page,
    pageSize,
    count: async () => (await baseCount)[0]?.total ?? 0,
    rows: () =>
      withPagination(
        db
          .select({ invoice: billingInvoices, tenantName: tenants.name })
          .from(billingInvoices)
          .leftJoin(tenants, eq(tenants.id, billingInvoices.tenantId))
          .where(where)
          .orderBy(desc(billingInvoices.id))
          .$dynamic(),
        page,
        pageSize,
      ),
    map: (row) => mapInvoice(row.invoice, { tenantName: row.tenantName }),
  });
}

function currentTenantId(): number {
  const tenantId = requireTenantScopeId(currentUser());
  if (tenantId == null) throw new HTTPException(400, { message: '请选择租户视角后操作' });
  return tenantId;
}

export async function getInvoiceDetail(id: number, tenantId?: number): Promise<BillingInvoice> {
  const where =
    tenantId == null
      ? eq(billingInvoices.id, id)
      : and(eq(billingInvoices.id, id), eq(billingInvoices.tenantId, tenantId))!;
  const [row] = await db
    .select({ invoice: billingInvoices, tenantName: tenants.name })
    .from(billingInvoices)
    .leftJoin(tenants, eq(tenants.id, billingInvoices.tenantId))
    .where(where)
    .limit(1);
  const record = requireRow(row, '账单不存在');
  const items = await db
    .select()
    .from(billingInvoiceItems)
    .where(eq(billingInvoiceItems.invoiceId, id))
    .orderBy(billingInvoiceItems.id);
  return mapInvoice(record.invoice, { tenantName: record.tenantName, items });
}

async function resolvePlatformPaymentApplicationId(): Promise<number> {
  const settings = await getSettings('billing');
  if (settings.platformPaymentApplicationId != null) {
    const [app] = await db
      .select({ id: paymentApps.id, status: paymentApps.status, tenantId: paymentApps.tenantId })
      .from(paymentApps)
      .where(eq(paymentApps.id, settings.platformPaymentApplicationId))
      .limit(1);
    if (!app || app.tenantId !== null || app.status !== 'enabled') {
      throw new HTTPException(400, { message: '计费设置中的平台收款支付应用不存在、未启用或不是平台级应用' });
    }
    return app.id;
  }
  const rows = await db
    .select({ id: paymentApps.id })
    .from(paymentApps)
    .where(and(isNull(paymentApps.tenantId), eq(paymentApps.status, 'enabled')));
  if (rows.length === 0) {
    throw new HTTPException(400, { message: '平台尚未配置用于租户计费收款的支付应用，请先在计费设置中配置' });
  }
  if (rows.length > 1) {
    throw new HTTPException(400, { message: '存在多个平台收款支付应用，请在计费设置中明确指定' });
  }
  return rows[0].id;
}

export async function payInvoice(id: number, payMethod: PaymentCashierMethod): Promise<BillingPayInvoiceResult> {
  const user = currentUser();
  const tenantId = currentTenantId();
  const [invoice] = await db
    .select()
    .from(billingInvoices)
    .where(and(eq(billingInvoices.id, id), eq(billingInvoices.tenantId, tenantId)))
    .limit(1);
  const row = requireRow(invoice, '账单不存在');
  if (row.status === 'paid') throw new HTTPException(400, { message: '账单已支付' });
  if (row.status !== 'open') throw new HTTPException(400, { message: '当前账单状态不可支付' });
  if (row.amountDue <= 0) throw new HTTPException(400, { message: '账单无需支付' });
  const applicationId = await withDbScope({ mode: 'tenantless', reason: 'billing:resolve-platform-app' }, () =>
    resolvePlatformPaymentApplicationId(),
  );
  const result = await withDbScope({ mode: 'tenantless', reason: 'billing:saas-invoice-pay' }, () =>
    createPayment({
      tenantId: null,
      applicationId,
      bizType: BILLING_SAAS_INVOICE_BIZ_TYPE,
      bizId: row.invoiceNo,
      subject: `租户订阅费用 - ${row.invoiceNo}`,
      amount: row.amountDue,
      currency: 'CNY',
      payMethod,
      userId: user.userId,
      expireMinutes: 30,
    }),
  );
  return { orderNo: result.orderNo, paymentNo: result.paymentNo, payParams: result.payParams };
}

export async function markInvoiceOfflinePaid(id: number, remark?: string): Promise<BillingInvoice> {
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(billingInvoices).where(eq(billingInvoices.id, id)).for('update').limit(1);
    const invoice = requireRow(row, '账单不存在');
    if (invoice.status === 'paid') throw new HTTPException(400, { message: '账单已支付' });
    if (invoice.status !== 'open' && invoice.status !== 'draft')
      throw new HTTPException(400, { message: '当前账单状态不可收款' });
    const [updated] = await tx
      .update(billingInvoices)
      .set({
        status: 'paid',
        amountPaid: invoice.amountDue,
        amountDue: 0,
        paidAt: new Date(),
        paidMethod: 'offline',
        remark: remark ?? invoice.remark,
        version: invoice.version + 1,
      })
      .where(eq(billingInvoices.id, id))
      .returning();
    await settleSubscriptionForPaidInvoiceWithin(tx, updated);
  });
  invalidateTenantEntitlements();
  return getInvoiceDetail(id);
}

export async function voidInvoice(id: number, reason?: string): Promise<BillingInvoice> {
  const [row] = await db.transaction(async (tx) => {
    const [invoiceRow] = await tx
      .select()
      .from(billingInvoices)
      .where(eq(billingInvoices.id, id))
      .for('update')
      .limit(1);
    const invoice = requireRow(invoiceRow, '账单不存在');
    if (invoice.status === 'paid') throw new HTTPException(400, { message: '已支付账单不可作废' });
    if (invoice.status !== 'open' && invoice.status !== 'draft')
      throw new HTTPException(400, { message: '当前账单状态不可作废' });
    const [updated] = await tx
      .update(billingInvoices)
      .set({
        status: 'void',
        remark: reason ?? invoice.remark,
        version: invoice.version + 1,
      })
      .where(eq(billingInvoices.id, id))
      .returning();
    if (invoice.changeId != null) {
      await tx
        .update(billingSubscriptionChanges)
        .set({ status: 'canceled' })
        .where(eq(billingSubscriptionChanges.id, invoice.changeId));
    }
    return [updated];
  });
  return getInvoiceDetail(row.id);
}

export async function listSelfInvoices(
  q: QueryOutputOf<typeof billingSelfContract.invoices>,
): Promise<{ list: BillingInvoice[]; total: number; page: number; pageSize: number }> {
  const tenantId = currentTenantId();
  const where = buildWhere(
    eq(billingInvoices.tenantId, tenantId),
    q.status ? eq(billingInvoices.status, q.status) : undefined,
  );
  return buildListResult({
    page: q.page,
    pageSize: q.pageSize,
    count: () => db.$count(billingInvoices, where),
    rows: () =>
      withPagination(
        db.select().from(billingInvoices).where(where).orderBy(desc(billingInvoices.id)).$dynamic(),
        q.page,
        q.pageSize,
      ),
    map: (row) => mapInvoice(row),
  });
}

export async function getSelfInvoiceDetail(id: number): Promise<BillingInvoice> {
  return getInvoiceDetail(id, currentTenantId());
}

/** 支付成功事件本地结算入口：在支付消费同一事务内核销租户账单。 */
export async function settleBillingInvoiceFromPaymentWithin(
  tx: DbTransaction,
  event: { bizType: string; bizId: string; orderNo: string; amount: number; currency: string },
): Promise<void> {
  if (event.bizType !== BILLING_SAAS_INVOICE_BIZ_TYPE) return;
  const [row] = await tx
    .select()
    .from(billingInvoices)
    .where(eq(billingInvoices.invoiceNo, event.bizId))
    .for('update')
    .limit(1);
  if (!row) throw new Error(`Billing invoice not found for payment: ${event.bizId}`);
  if (row.status === 'paid') {
    if (row.paidPaymentNo === event.orderNo) return;
    throw new Error(`Billing invoice already paid by another payment: ${row.invoiceNo}`);
  }
  if (row.status !== 'open') throw new Error(`Billing invoice ${row.invoiceNo} is not open for settlement`);
  if (row.currency !== event.currency || row.amountDue !== event.amount) {
    throw new Error(
      `Billing invoice settlement mismatch: expected ${row.amountDue} ${row.currency}, got ${event.amount} ${event.currency}`,
    );
  }
  const [updated] = await tx
    .update(billingInvoices)
    .set({
      status: 'paid',
      amountPaid: row.amountDue,
      amountDue: 0,
      paidAt: new Date(),
      paidPaymentNo: event.orderNo,
      paidMethod: 'online',
      version: row.version + 1,
    })
    .where(eq(billingInvoices.id, row.id))
    .returning();
  await settleSubscriptionForPaidInvoiceWithin(tx, updated);
}
