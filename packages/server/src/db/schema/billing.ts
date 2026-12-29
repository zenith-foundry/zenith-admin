import { sql } from 'drizzle-orm';
import {
  pgTable,
  varchar,
  pgEnum,
  integer,
  boolean,
  text,
  jsonb,
  unique,
  uniqueIndex,
  index,
  primaryKey,
} from './pg-core';
import { auditColumns, tenantIdColumn } from './core';
import { timestampColumns, idColumn, statusColumn, sortColumn, remarkColumn, timestamptz } from './common';
import type { BillingQuotas } from '@zenith/shared/billing';

export const billingPlanVisibilityEnum = pgEnum('billing_plan_visibility', ['public', 'hidden']);
export const billingPlanVersionStatusEnum = pgEnum('billing_plan_version_status', ['draft', 'published', 'retired']);
export const billingIntervalEnum = pgEnum('billing_interval', ['month', 'year']);
export const billingSubscriptionStatusEnum = pgEnum('billing_subscription_status', [
  'trialing',
  'active',
  'past_due',
  'suspended',
  'expired',
  'canceled',
]);
export const billingSubscriptionSourceEnum = pgEnum('billing_subscription_source', [
  'self_service',
  'admin_assign',
  'admin_comp',
]);
export const billingChangeTypeEnum = pgEnum('billing_change_type', [
  'upgrade',
  'downgrade',
  'quantity_change',
  'interval_change',
  'cancel',
  'reactivate',
  'extend',
  'assign',
  'comp',
]);
export const billingChangeModeEnum = pgEnum('billing_change_mode', ['immediate', 'period_end']);
export const billingChangeStatusEnum = pgEnum('billing_change_status', ['pending', 'applied', 'canceled', 'failed']);
export const billingInvoiceKindEnum = pgEnum('billing_invoice_kind', [
  'subscription',
  'renewal',
  'proration',
  'overage',
  'manual',
  'credit_note',
]);
export const billingInvoiceStatusEnum = pgEnum('billing_invoice_status', [
  'draft',
  'open',
  'paid',
  'void',
  'uncollectible',
  'refunded',
]);
export const billingPaymentMethodEnum = pgEnum('billing_payment_method', ['online', 'offline', 'credit', 'comp']);

export const billingPlans = pgTable(
  'billing_plans',
  {
    id: idColumn(),
    code: varchar({ length: 50 }).notNull().unique('billing_plans_code_unique'),
    name: varchar({ length: 100 }).notNull(),
    description: text(),
    tier: integer().notNull().default(0),
    visibility: billingPlanVisibilityEnum().notNull().default('public'),
    status: statusColumn(),
    sort: sortColumn(),
    remark: remarkColumn(500),
    ...auditColumns(),
    ...timestampColumns(),
  },
  (t) => [index('billing_plans_status_idx').on(t.status)],
);

export type BillingPlanRow = typeof billingPlans.$inferSelect;
export type NewBillingPlan = typeof billingPlans.$inferInsert;

export const billingPlanVersions = pgTable(
  'billing_plan_versions',
  {
    id: idColumn(),
    planId: integer()
      .notNull()
      .references(() => billingPlans.id, { onDelete: 'cascade' }),
    version: integer().notNull(),
    status: billingPlanVersionStatusEnum().notNull().default('draft'),
    trialDays: integer().notNull().default(14),
    quotas: jsonb().$type<BillingQuotas>(),
    publishedAt: timestamptz(),
    retiredAt: timestamptz(),
    ...auditColumns(),
    ...timestampColumns(),
  },
  (t) => [unique('billing_plan_versions_plan_version_unique').on(t.planId, t.version)],
);

export type BillingPlanVersionRow = typeof billingPlanVersions.$inferSelect;
export type NewBillingPlanVersion = typeof billingPlanVersions.$inferInsert;

export const billingPlanVersionFeatures = pgTable(
  'billing_plan_version_features',
  {
    planVersionId: integer()
      .notNull()
      .references(() => billingPlanVersions.id, { onDelete: 'cascade' }),
    featureKey: varchar({ length: 50 }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.planVersionId, t.featureKey] })],
);

export type BillingPlanVersionFeatureRow = typeof billingPlanVersionFeatures.$inferSelect;

export const billingPlanPrices = pgTable(
  'billing_plan_prices',
  {
    id: idColumn(),
    planVersionId: integer()
      .notNull()
      .references(() => billingPlanVersions.id, { onDelete: 'cascade' }),
    currency: varchar({ length: 8 }).notNull().default('CNY'),
    interval: billingIntervalEnum().notNull().default('month'),
    amount: integer().notNull().default(0),
    includedSeats: integer().notNull().default(20),
    seatUnitAmount: integer().notNull().default(0),
    status: statusColumn(),
    ...auditColumns(),
    ...timestampColumns(),
  },
  (t) => [unique('billing_plan_prices_version_currency_interval_unique').on(t.planVersionId, t.currency, t.interval)],
);

export type BillingPlanPriceRow = typeof billingPlanPrices.$inferSelect;
export type NewBillingPlanPrice = typeof billingPlanPrices.$inferInsert;

export const billingProfiles = pgTable(
  'billing_profiles',
  {
    id: idColumn(),
    tenantId: tenantIdColumn('cascade').notNull().unique('billing_profiles_tenant_unique'),
    billingEmail: varchar({ length: 128 }),
    contactName: varchar({ length: 64 }),
    contactPhone: varchar({ length: 32 }),
    invoiceTitle: varchar({ length: 200 }),
    taxNo: varchar({ length: 64 }),
    address: varchar({ length: 256 }),
    phone: varchar({ length: 32 }),
    bankName: varchar({ length: 128 }),
    bankAccount: varchar({ length: 64 }),
    remark: remarkColumn(500),
    ...auditColumns(),
    ...timestampColumns(),
  },
  (t) => [index('billing_profiles_tenant_idx').on(t.tenantId)],
);

export type BillingProfileRow = typeof billingProfiles.$inferSelect;

export const billingAccounts = pgTable('billing_accounts', {
  id: idColumn(),
  tenantId: tenantIdColumn('cascade').notNull().unique('billing_accounts_tenant_unique'),
  currency: varchar({ length: 8 }).notNull().default('CNY'),
  creditBalance: integer().notNull().default(0),
  trialUsed: boolean().notNull().default(false),
  ...auditColumns(),
  ...timestampColumns(),
});

export type BillingAccountRow = typeof billingAccounts.$inferSelect;

export const billingCreditLedger = pgTable(
  'billing_credit_ledger',
  {
    id: idColumn(),
    tenantId: tenantIdColumn('cascade').notNull(),
    currency: varchar({ length: 8 }).notNull().default('CNY'),
    amount: integer().notNull(),
    balanceAfter: integer().notNull(),
    type: varchar({ length: 32 }).notNull(),
    refType: varchar({ length: 32 }),
    refId: varchar({ length: 128 }),
    remark: varchar({ length: 256 }),
    createdAt: timestamptz().defaultNow().notNull(),
  },
  (t) => [index('billing_credit_ledger_tenant_idx').on(t.tenantId, t.createdAt)],
);

export const billingSubscriptions = pgTable(
  'billing_subscriptions',
  {
    id: idColumn(),
    tenantId: tenantIdColumn('cascade').notNull(),
    planId: integer()
      .notNull()
      .references(() => billingPlans.id, { onDelete: 'restrict' }),
    planVersionId: integer()
      .notNull()
      .references(() => billingPlanVersions.id, { onDelete: 'restrict' }),
    priceId: integer()
      .notNull()
      .references(() => billingPlanPrices.id, { onDelete: 'restrict' }),
    status: billingSubscriptionStatusEnum().notNull().default('trialing'),
    seats: integer().notNull().default(1),
    currency: varchar({ length: 8 }).notNull().default('CNY'),
    interval: billingIntervalEnum().notNull().default('month'),
    autoRenew: boolean().notNull().default(true),
    startedAt: timestamptz().defaultNow().notNull(),
    trialEndsAt: timestamptz(),
    currentPeriodStart: timestamptz(),
    currentPeriodEnd: timestamptz(),
    graceEndsAt: timestamptz(),
    cancelAtPeriodEnd: boolean().notNull().default(false),
    endedAt: timestamptz(),
    source: billingSubscriptionSourceEnum().notNull().default('self_service'),
    remark: varchar({ length: 500 }),
    version: integer().notNull().default(0),
    ...auditColumns(),
    ...timestampColumns(),
  },
  (t) => [
    index('billing_subscriptions_tenant_idx').on(t.tenantId),
    index('billing_subscriptions_status_idx').on(t.status),
    uniqueIndex('billing_subscriptions_active_tenant_unique')
      .on(t.tenantId)
      .where(sql`${t.status} in ('trialing', 'active', 'past_due', 'suspended')`),
  ],
);

export type BillingSubscriptionRow = typeof billingSubscriptions.$inferSelect;
export type NewBillingSubscription = typeof billingSubscriptions.$inferInsert;

export const billingSubscriptionChanges = pgTable(
  'billing_subscription_changes',
  {
    id: idColumn(),
    tenantId: tenantIdColumn('cascade').notNull(),
    subscriptionId: integer()
      .notNull()
      .references(() => billingSubscriptions.id, { onDelete: 'cascade' }),
    type: billingChangeTypeEnum().notNull(),
    fromPlanVersionId: integer().references(() => billingPlanVersions.id, { onDelete: 'set null' }),
    toPlanVersionId: integer().references(() => billingPlanVersions.id, { onDelete: 'set null' }),
    fromPriceId: integer().references(() => billingPlanPrices.id, { onDelete: 'set null' }),
    toPriceId: integer().references(() => billingPlanPrices.id, { onDelete: 'set null' }),
    fromSeats: integer(),
    toSeats: integer(),
    fromInterval: billingIntervalEnum(),
    toInterval: billingIntervalEnum(),
    effectiveMode: billingChangeModeEnum().notNull().default('immediate'),
    effectiveAt: timestamptz().notNull(),
    status: billingChangeStatusEnum().notNull().default('pending'),
    quote: jsonb().$type<Record<string, unknown>>(),
    invoiceId: integer(),
    appliedAt: timestamptz(),
    ...auditColumns(),
    ...timestampColumns(),
  },
  (t) => [index('billing_subscription_changes_subscription_idx').on(t.subscriptionId, t.status)],
);

export type BillingSubscriptionChangeRow = typeof billingSubscriptionChanges.$inferSelect;

export const billingInvoices = pgTable(
  'billing_invoices',
  {
    id: idColumn(),
    tenantId: tenantIdColumn('cascade').notNull(),
    invoiceNo: varchar({ length: 64 }).notNull().unique('billing_invoices_invoice_no_unique'),
    subscriptionId: integer().references(() => billingSubscriptions.id, { onDelete: 'set null' }),
    changeId: integer().references(() => billingSubscriptionChanges.id, { onDelete: 'set null' }),
    kind: billingInvoiceKindEnum().notNull().default('subscription'),
    status: billingInvoiceStatusEnum().notNull().default('open'),
    currency: varchar({ length: 8 }).notNull().default('CNY'),
    subtotal: integer().notNull().default(0),
    discountAmount: integer().notNull().default(0),
    taxAmount: integer().notNull().default(0),
    totalAmount: integer().notNull().default(0),
    amountPaid: integer().notNull().default(0),
    amountDue: integer().notNull().default(0),
    dueAt: timestamptz(),
    issuedAt: timestamptz(),
    paidAt: timestamptz(),
    periodStart: timestamptz(),
    periodEnd: timestamptz(),
    billingReason: varchar({ length: 128 }),
    billingSnapshot: jsonb().$type<Record<string, unknown>>(),
    paidPaymentNo: varchar({ length: 64 }),
    paidMethod: billingPaymentMethodEnum(),
    parentInvoiceId: integer(),
    remark: varchar({ length: 256 }),
    version: integer().notNull().default(0),
    ...auditColumns(),
    ...timestampColumns(),
  },
  (t) => [
    index('billing_invoices_tenant_idx').on(t.tenantId),
    index('billing_invoices_subscription_idx').on(t.subscriptionId),
    index('billing_invoices_status_idx').on(t.status),
  ],
);

export type BillingInvoiceRow = typeof billingInvoices.$inferSelect;
export type NewBillingInvoice = typeof billingInvoices.$inferInsert;

export const billingInvoiceItems = pgTable(
  'billing_invoice_items',
  {
    id: idColumn(),
    tenantId: tenantIdColumn('cascade').notNull(),
    invoiceId: integer()
      .notNull()
      .references(() => billingInvoices.id, { onDelete: 'cascade' }),
    itemType: varchar({ length: 32 }).notNull(),
    description: varchar({ length: 256 }).notNull(),
    quantity: integer().notNull().default(1),
    unitPrice: integer().notNull().default(0),
    amount: integer().notNull().default(0),
    periodStart: timestamptz(),
    periodEnd: timestamptz(),
    metric: varchar({ length: 64 }),
    metadata: jsonb().$type<Record<string, unknown>>(),
  },
  (t) => [index('billing_invoice_items_invoice_idx').on(t.invoiceId)],
);

export type BillingInvoiceItemRow = typeof billingInvoiceItems.$inferSelect;

export const billingInvoiceRequests = pgTable(
  'billing_invoice_requests',
  {
    id: idColumn(),
    tenantId: tenantIdColumn('cascade').notNull(),
    invoiceId: integer()
      .notNull()
      .references(() => billingInvoices.id, { onDelete: 'cascade' }),
    type: varchar({ length: 32 }).notNull().default('company'),
    title: varchar({ length: 200 }).notNull(),
    taxNo: varchar({ length: 64 }),
    email: varchar({ length: 128 }),
    address: varchar({ length: 256 }),
    phone: varchar({ length: 32 }),
    bankName: varchar({ length: 128 }),
    bankAccount: varchar({ length: 64 }),
    status: varchar({ length: 32 }).notNull().default('pending'),
    fileId: integer(),
    handledBy: integer(),
    handledAt: timestamptz(),
    remark: varchar({ length: 256 }),
    ...auditColumns(),
    ...timestampColumns(),
  },
  (t) => [index('billing_invoice_requests_tenant_idx').on(t.tenantId)],
);

export type BillingInvoiceRequestRow = typeof billingInvoiceRequests.$inferSelect;

export const billingUsageEvents = pgTable(
  'billing_usage_events',
  {
    id: idColumn(),
    tenantId: tenantIdColumn('cascade').notNull(),
    metric: varchar({ length: 64 }).notNull(),
    quantity: integer().notNull(),
    occurredAt: timestamptz().defaultNow().notNull(),
    sourceType: varchar({ length: 64 }),
    sourceId: varchar({ length: 128 }),
    idempotencyKey: varchar({ length: 128 }).notNull(),
    metadata: jsonb().$type<Record<string, unknown>>(),
  },
  (t) => [unique('billing_usage_events_idempotency_unique').on(t.tenantId, t.metric, t.idempotencyKey)],
);

export type BillingUsageEventRow = typeof billingUsageEvents.$inferSelect;

export const billingUsageRollups = pgTable(
  'billing_usage_rollups',
  {
    id: idColumn(),
    tenantId: tenantIdColumn('cascade').notNull(),
    metric: varchar({ length: 64 }).notNull(),
    periodStart: timestamptz().notNull(),
    periodEnd: timestamptz().notNull(),
    used: integer().notNull().default(0),
    included: integer(),
    overageQuantity: integer().notNull().default(0),
    overageAmount: integer().notNull().default(0),
    updatedAt: timestamptz().defaultNow().notNull(),
  },
  (t) => [unique('billing_usage_rollups_scope_unique').on(t.tenantId, t.metric, t.periodStart)],
);

export type BillingUsageRollupRow = typeof billingUsageRollups.$inferSelect;

export const billingSubscriptionEventTypes = pgEnum('billing_subscription_event_type', [
  'created',
  'activated',
  'renewed',
  'upgraded',
  'downgraded',
  'past_due',
  'suspended',
  'reactivated',
  'canceled',
  'expired',
  'extended',
]);
