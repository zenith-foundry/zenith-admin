import * as z from 'zod';
import {
  auditFieldsSchema,
  idParam,
  keywordQuery,
  paginated,
  paginationQuery,
  queryEnum,
  requiredIdQuery,
} from '../../core/api-schemas';
import { defineContract, op } from '../../core/contract';
import {
  BILLING_INVOICE_KINDS,
  BILLING_INVOICE_KIND_OPTIONS,
  BILLING_INVOICE_STATUSES,
  BILLING_INVOICE_STATUS_OPTIONS,
} from '../constants';
import {
  changeBillingPlanSchema,
  markBillingInvoiceOfflinePaidSchema,
  payBillingInvoiceSchema,
  voidBillingInvoiceSchema,
} from '../validation';
import { createPaymentResultSchema } from '../../payment/contracts/payment-orders';
import {
  billingPlanChangePreviewSchema,
  billingPlanChangeResultSchema,
  billingSubscriptionOverviewSchema,
  billingSubscriptionSchema,
} from './billing-subscriptions';

export const billingInvoiceItemSchema = z
  .object({
    id: z.int(),
    itemType: z.string(),
    description: z.string(),
    quantity: z.int(),
    unitPrice: z.int(),
    amount: z.int(),
    periodStart: z.string().nullable().optional(),
    periodEnd: z.string().nullable().optional(),
    metric: z.string().nullable().optional(),
  })
  .meta({ id: 'BillingInvoiceItem' });

export type BillingInvoiceItem = z.infer<typeof billingInvoiceItemSchema>;

export const billingInvoiceSchema = z
  .object({
    id: z.int(),
    invoiceNo: z.string(),
    tenantId: z.int(),
    tenantName: z.string().nullable().optional(),
    subscriptionId: z.int().nullable().optional(),
    changeId: z.int().nullable().optional(),
    kind: z.enum(BILLING_INVOICE_KINDS),
    status: z.enum(BILLING_INVOICE_STATUSES),
    currency: z.string(),
    subtotal: z.int(),
    discountAmount: z.int(),
    taxAmount: z.int(),
    totalAmount: z.int(),
    amountPaid: z.int(),
    amountDue: z.int(),
    dueAt: z.string().nullable().optional(),
    issuedAt: z.string().nullable().optional(),
    paidAt: z.string().nullable().optional(),
    periodStart: z.string().nullable().optional(),
    periodEnd: z.string().nullable().optional(),
    billingReason: z.string().nullable().optional(),
    billingSnapshot: z.record(z.string(), z.unknown()).nullable().optional(),
    paidPaymentNo: z.string().nullable().optional(),
    paidMethod: z.string().nullable().optional(),
    parentInvoiceId: z.int().nullable().optional(),
    remark: z.string().nullable().optional(),
    items: z.array(billingInvoiceItemSchema).optional(),
    ...auditFieldsSchema,
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .meta({ id: 'BillingInvoice' });

export type BillingInvoice = z.infer<typeof billingInvoiceSchema>;

export const billingInvoiceListQuery = paginationQuery.extend({
  keyword: keywordQuery('账单号 / 租户名称'),
  status: queryEnum(BILLING_INVOICE_STATUSES, { options: BILLING_INVOICE_STATUS_OPTIONS }),
  kind: queryEnum(BILLING_INVOICE_KINDS, { options: BILLING_INVOICE_KIND_OPTIONS }),
});

export const billingPayInvoiceResultSchema = z
  .object({
    orderNo: z.string(),
    paymentNo: z.string(),
    payParams: createPaymentResultSchema,
  })
  .meta({ id: 'BillingPayInvoiceResult' });

export type BillingPayInvoiceResult = z.infer<typeof billingPayInvoiceResultSchema>;

export const billingInvoiceContract = defineContract(
  '/api/billing/invoices',
  {
    list: op.get('/', {
      access: { permission: 'billing:invoice:list', platformOnly: true },
      query: billingInvoiceListQuery,
      response: paginated(billingInvoiceSchema),
      summary: '计费账单列表',
    }),
    detail: op.get('/{id}', {
      access: { permission: 'billing:invoice:list', platformOnly: true },
      params: idParam,
      response: billingInvoiceSchema,
      summary: '计费账单详情',
    }),
    markOfflinePaid: op.post('/{id}/mark-offline-paid', {
      command: {
        type: 'billing.invoices.mark-offline-paid',
        execution: 'sync',
        idempotency: 'required',
        maxExecutionMs: 2000,
      },
      access: { permission: 'billing:invoice:manage', platformOnly: true },
      audit: '标记账单线下已支付',
      params: idParam,
      body: markBillingInvoiceOfflinePaidSchema,
      response: billingInvoiceSchema,
      summary: '标记账单为线下已支付',
    }),
    void: op.post('/{id}/void', {
      command: { type: 'billing.invoices.void', execution: 'sync', idempotency: 'required', maxExecutionMs: 2000 },
      access: { permission: 'billing:invoice:manage', platformOnly: true },
      audit: '作废账单',
      params: idParam,
      body: voidBillingInvoiceSchema,
      response: billingInvoiceSchema,
      summary: '作废账单',
    }),
  },
  { auditModule: '计费账单', tags: ['计费中心'] },
);

export const billingSelfInvoiceListQuery = paginationQuery.extend({
  status: queryEnum(BILLING_INVOICE_STATUSES, { options: BILLING_INVOICE_STATUS_OPTIONS }),
});

export const billingSelfContract = defineContract(
  '/api/billing/me',
  {
    overview: op.get('/overview', {
      access: { permission: 'billing:self:view' },
      response: billingSubscriptionOverviewSchema,
      summary: '当前租户订阅总览',
    }),
    changePreview: op.get('/change-preview', {
      access: { permission: 'billing:self:view' },
      query: z.object({
        planVersionId: requiredIdQuery('套餐版本'),
        interval: z.enum(['month', 'year']).optional(),
        seats: z.coerce.number().int().positive().optional(),
      }),
      response: billingPlanChangePreviewSchema,
      summary: '套餐变更预览',
    }),
    changePlan: op.post('/change-plan', {
      command: { type: 'billing.self.change-plan', execution: 'sync', idempotency: 'required', maxExecutionMs: 2000 },
      access: { permission: 'billing:self:manage' },
      audit: '租户变更套餐',
      body: changeBillingPlanSchema,
      response: billingPlanChangeResultSchema,
      summary: '变更当前租户套餐',
    }),
    cancel: op.post('/cancel', {
      command: { type: 'billing.self.cancel', execution: 'sync', idempotency: 'required', maxExecutionMs: 2000 },
      access: { permission: 'billing:self:manage' },
      audit: '租户取消续费',
      body: z.object({ reason: z.string().max(256).optional() }),
      response: billingSubscriptionSchema,
      summary: '取消订阅自动续费',
    }),
    resume: op.post('/resume', {
      command: { type: 'billing.self.resume', execution: 'sync', idempotency: 'required', maxExecutionMs: 2000 },
      access: { permission: 'billing:self:manage' },
      audit: '租户恢复续费',
      response: billingSubscriptionSchema,
      summary: '恢复订阅自动续费',
    }),
    invoices: op.get('/invoices', {
      access: { permission: 'billing:self:view' },
      query: billingSelfInvoiceListQuery,
      response: paginated(billingInvoiceSchema),
      summary: '当前租户账单列表',
    }),
    invoiceDetail: op.get('/invoices/{id}', {
      access: { permission: 'billing:self:view' },
      params: idParam,
      response: billingInvoiceSchema,
      summary: '当前租户账单详情',
    }),
    payInvoice: op.post('/invoices/{id}/pay', {
      command: {
        type: 'billing.self.pay-invoice',
        execution: 'sync',
        idempotency: 'natural',
        idempotencyReason: 'state-idempotent',
        maxExecutionMs: 2000,
      },
      access: { permission: 'billing:self:manage' },
      audit: '租户支付账单',
      params: idParam,
      body: payBillingInvoiceSchema,
      response: billingPayInvoiceResultSchema,
      summary: '发起账单支付',
    }),
  },
  { auditModule: '租户计费', tags: ['计费中心'] },
);
