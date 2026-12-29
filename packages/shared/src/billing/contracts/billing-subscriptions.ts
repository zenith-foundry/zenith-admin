import * as z from 'zod';
import {
  auditFieldsSchema,
  idParam,
  keywordQuery,
  paginated,
  paginationQuery,
  queryEnum,
} from '../../core/api-schemas';
import { defineContract, op } from '../../core/contract';
import {
  BILLING_INTERVALS,
  BILLING_SUBSCRIPTION_SOURCES,
  BILLING_SUBSCRIPTION_STATUSES,
  BILLING_SUBSCRIPTION_STATUS_OPTIONS,
} from '../constants';
import {
  cancelBillingSubscriptionSchema,
  createBillingSubscriptionSchema,
  extendBillingSubscriptionSchema,
  setBillingSubscriptionStatusSchema,
} from '../validation';
import { billingPlanVersionSchema } from './billing-plans';

export const billingSubscriptionSchema = z
  .object({
    id: z.int(),
    tenantId: z.int(),
    tenantName: z.string().nullable().optional(),
    planId: z.int(),
    planCode: z.string().nullable().optional(),
    planName: z.string().nullable().optional(),
    planVersionId: z.int(),
    planVersion: z.int().nullable().optional(),
    status: z.enum(BILLING_SUBSCRIPTION_STATUSES),
    seats: z.int(),
    currency: z.string(),
    interval: z.enum(BILLING_INTERVALS),
    autoRenew: z.boolean(),
    trialEndsAt: z.string().nullable().optional(),
    currentPeriodStart: z.string().nullable().optional(),
    currentPeriodEnd: z.string().nullable().optional(),
    graceEndsAt: z.string().nullable().optional(),
    cancelAtPeriodEnd: z.boolean(),
    endedAt: z.string().nullable().optional(),
    source: z.enum(BILLING_SUBSCRIPTION_SOURCES),
    remark: z.string().nullable().optional(),
    ...auditFieldsSchema,
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .meta({ id: 'BillingSubscription' });

export type BillingSubscription = z.infer<typeof billingSubscriptionSchema>;

export const billingUsageSchema = z
  .object({
    seats: z.object({
      used: z.int(),
      limit: z.int().nullable(),
    }),
    quotas: z
      .object({
        maxUsers: z.int().nullable().optional(),
        storageBytes: z.int().nullable().optional(),
        aiTokensMonthly: z.int().nullable().optional(),
        apiRequestsMonthly: z.int().nullable().optional(),
      })
      .nullable()
      .optional(),
  })
  .meta({ id: 'BillingUsage' });

export type BillingUsage = z.infer<typeof billingUsageSchema>;

export const billingSubscriptionOverviewSchema = z
  .object({
    subscription: billingSubscriptionSchema.nullable(),
    planVersion: billingPlanVersionSchema.nullable().optional(),
    features: z.array(z.string()),
    usage: billingUsageSchema.nullable(),
  })
  .meta({ id: 'BillingSubscriptionOverview' });

export type BillingSubscriptionOverview = z.infer<typeof billingSubscriptionOverviewSchema>;

export const billingPlanChangePreviewSchema = z
  .object({
    fromPlanName: z.string(),
    toPlanName: z.string(),
    fromPlanVersionId: z.int(),
    toPlanVersionId: z.int(),
    fromInterval: z.enum(BILLING_INTERVALS),
    toInterval: z.enum(BILLING_INTERVALS),
    fromAmount: z.int(),
    toAmount: z.int(),
    creditAmount: z.int(),
    chargeAmount: z.int(),
    creditBalanceApplied: z.int(),
    amountDue: z.int(),
    effectiveMode: z.enum(['immediate', 'period_end']),
    effectiveAt: z.string(),
    currentPeriodEnd: z.string().nullable(),
    seats: z.int(),
    changeType: z.enum(['upgrade', 'downgrade']),
  })
  .meta({ id: 'BillingPlanChangePreview' });

export type BillingPlanChangePreview = z.infer<typeof billingPlanChangePreviewSchema>;

export const billingPlanChangeResultSchema = z
  .object({
    subscription: billingSubscriptionSchema,
    invoice: z
      .object({
        id: z.int(),
        invoiceNo: z.string(),
        status: z.string(),
        amountDue: z.int(),
        totalAmount: z.int(),
        kind: z.string(),
      })
      .nullable(),
    effectiveMode: z.enum(['immediate', 'period_end']),
    effectiveAt: z.string(),
  })
  .meta({ id: 'BillingPlanChangeResult' });

export type BillingPlanChangeResult = z.infer<typeof billingPlanChangeResultSchema>;

export const billingSubscriptionListQuery = paginationQuery.extend({
  keyword: keywordQuery('租户名称 / 租户编码'),
  status: queryEnum(BILLING_SUBSCRIPTION_STATUSES, { options: BILLING_SUBSCRIPTION_STATUS_OPTIONS }),
});

export const billingSubscriptionContract = defineContract(
  '/api/billing/subscriptions',
  {
    list: op.get('/', {
      access: { permission: 'billing:subscription:list', platformOnly: true },
      query: billingSubscriptionListQuery,
      response: paginated(billingSubscriptionSchema),
      summary: '租户订阅列表',
    }),
    detail: op.get('/{id}', {
      access: { permission: 'billing:subscription:list', platformOnly: true },
      params: idParam,
      response: billingSubscriptionSchema,
      summary: '租户订阅详情',
    }),
    create: op.post('/', {
      command: {
        type: 'billing.subscriptions.create',
        execution: 'sync',
        idempotency: 'required',
        maxExecutionMs: 2000,
      },
      access: { permission: 'billing:subscription:manage', platformOnly: true },
      audit: '分配租户订阅',
      body: createBillingSubscriptionSchema,
      response: billingSubscriptionSchema,
      summary: '创建 / 分配租户订阅',
    }),
    extend: op.post('/{id}/extend', {
      command: {
        type: 'billing.subscriptions.extend',
        execution: 'sync',
        idempotency: 'required',
        maxExecutionMs: 2000,
      },
      access: { permission: 'billing:subscription:manage', platformOnly: true },
      audit: '延长租户订阅',
      params: idParam,
      body: extendBillingSubscriptionSchema,
      response: billingSubscriptionSchema,
      summary: '延长订阅有效期',
    }),
    cancel: op.post('/{id}/cancel', {
      command: {
        type: 'billing.subscriptions.cancel',
        execution: 'sync',
        idempotency: 'required',
        maxExecutionMs: 2000,
      },
      access: { permission: 'billing:subscription:manage', platformOnly: true },
      audit: '取消租户订阅',
      params: idParam,
      body: cancelBillingSubscriptionSchema,
      response: billingSubscriptionSchema,
      summary: '取消租户订阅',
    }),
    reactivate: op.post('/{id}/reactivate', {
      command: {
        type: 'billing.subscriptions.reactivate',
        execution: 'sync',
        idempotency: 'required',
        maxExecutionMs: 2000,
      },
      access: { permission: 'billing:subscription:manage', platformOnly: true },
      audit: '恢复租户订阅',
      params: idParam,
      response: billingSubscriptionSchema,
      summary: '恢复租户订阅',
    }),
    setStatus: op.post('/{id}/status', {
      command: {
        type: 'billing.subscriptions.set-status',
        execution: 'sync',
        idempotency: 'required',
        maxExecutionMs: 2000,
      },
      access: { permission: 'billing:subscription:manage', platformOnly: true },
      audit: '变更租户订阅状态',
      params: idParam,
      body: setBillingSubscriptionStatusSchema,
      response: billingSubscriptionSchema,
      summary: '设置订阅状态（停服 / 恢复）',
    }),
  },
  { auditModule: '租户订阅', tags: ['计费中心'] },
);
