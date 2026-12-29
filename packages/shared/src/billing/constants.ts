import { createLabelOptionsFromMap } from '../core/enum-options';

export const BILLING_PLAN_VISIBILITIES = ['public', 'hidden'] as const;
export type BillingPlanVisibility = (typeof BILLING_PLAN_VISIBILITIES)[number];

export const BILLING_PLAN_VERSION_STATUSES = ['draft', 'published', 'retired'] as const;
export type BillingPlanVersionStatus = (typeof BILLING_PLAN_VERSION_STATUSES)[number];

export const BILLING_INTERVALS = ['month', 'year'] as const;
export type BillingInterval = (typeof BILLING_INTERVALS)[number];

export const BILLING_SUBSCRIPTION_STATUSES = [
  'trialing',
  'active',
  'past_due',
  'suspended',
  'expired',
  'canceled',
] as const;
export type BillingSubscriptionStatus = (typeof BILLING_SUBSCRIPTION_STATUSES)[number];

export const BILLING_SUBSCRIPTION_SOURCES = ['self_service', 'admin_assign', 'admin_comp'] as const;
export type BillingSubscriptionSource = (typeof BILLING_SUBSCRIPTION_SOURCES)[number];

export const BILLING_CHANGE_TYPES = [
  'upgrade',
  'downgrade',
  'quantity_change',
  'interval_change',
  'cancel',
  'reactivate',
  'extend',
  'assign',
  'comp',
] as const;
export type BillingChangeType = (typeof BILLING_CHANGE_TYPES)[number];

export const BILLING_CHANGE_MODES = ['immediate', 'period_end'] as const;
export type BillingChangeMode = (typeof BILLING_CHANGE_MODES)[number];

export const BILLING_CHANGE_STATUSES = ['pending', 'applied', 'canceled', 'failed'] as const;
export type BillingChangeStatus = (typeof BILLING_CHANGE_STATUSES)[number];

export const BILLING_INVOICE_KINDS = [
  'subscription',
  'renewal',
  'proration',
  'overage',
  'manual',
  'credit_note',
] as const;
export type BillingInvoiceKind = (typeof BILLING_INVOICE_KINDS)[number];

export const BILLING_INVOICE_STATUSES = ['draft', 'open', 'paid', 'void', 'uncollectible', 'refunded'] as const;
export type BillingInvoiceStatus = (typeof BILLING_INVOICE_STATUSES)[number];

export const BILLING_PAYMENT_METHODS = ['online', 'offline', 'credit', 'comp'] as const;
export type BillingPaymentMethod = (typeof BILLING_PAYMENT_METHODS)[number];

export const BILLING_USAGE_METRICS = ['seats', 'storageBytes', 'aiTokensMonthly', 'apiRequestsMonthly'] as const;
export type BillingUsageMetric = (typeof BILLING_USAGE_METRICS)[number];

export const BILLING_SUBSCRIPTION_STATUS_LABELS: Record<BillingSubscriptionStatus, string> = {
  trialing: '试用中',
  active: '生效中',
  past_due: '已逾期',
  suspended: '已停服',
  expired: '已到期',
  canceled: '已取消',
};

export const BILLING_SUBSCRIPTION_STATUS_OPTIONS = createLabelOptionsFromMap(BILLING_SUBSCRIPTION_STATUS_LABELS);

export const BILLING_INVOICE_STATUS_LABELS: Record<BillingInvoiceStatus, string> = {
  draft: '草稿',
  open: '待支付',
  paid: '已支付',
  void: '已作废',
  uncollectible: '坏账',
  refunded: '已退款',
};

export const BILLING_INVOICE_STATUS_OPTIONS = createLabelOptionsFromMap(BILLING_INVOICE_STATUS_LABELS);

export const BILLING_INVOICE_KIND_LABELS: Record<BillingInvoiceKind, string> = {
  subscription: '订阅首期',
  renewal: '订阅续费',
  proration: '套餐变更补差',
  overage: '超量费用',
  manual: '手工账单',
  credit_note: '贷项通知',
};

export const BILLING_INVOICE_KIND_OPTIONS = createLabelOptionsFromMap(BILLING_INVOICE_KIND_LABELS);

export const BILLING_INTERVAL_LABELS: Record<BillingInterval, string> = {
  month: '月付',
  year: '年付',
};

export const BILLING_INTERVAL_OPTIONS = createLabelOptionsFromMap(BILLING_INTERVAL_LABELS);

export const BILLING_PLAN_VISIBILITY_LABELS: Record<BillingPlanVisibility, string> = {
  public: '公开',
  hidden: '隐藏',
};

export const BILLING_PLAN_VISIBILITY_OPTIONS = createLabelOptionsFromMap(BILLING_PLAN_VISIBILITY_LABELS);

export const BILLING_PAYMENT_METHOD_LABELS: Record<BillingPaymentMethod, string> = {
  online: '在线支付',
  offline: '线下收款',
  credit: '余额抵扣',
  comp: '赠送',
};

export const BILLING_SAAS_INVOICE_BIZ_TYPE = 'saas_invoice';
