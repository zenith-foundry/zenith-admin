import * as z from 'zod';
import { partialForUpdate } from '../core/validation';
import { LICENSE_FEATURES } from '../licensing/constants';
import { PAYMENT_CASHIER_METHODS } from '../payment/constants';
import { BILLING_INTERVALS, BILLING_PLAN_VISIBILITIES, BILLING_SUBSCRIPTION_STATUSES } from './constants';

export const billingQuotasSchema = z.object({
  maxUsers: z.int().positive().nullable().optional(),
  storageBytes: z.int().nonnegative().nullable().optional(),
  aiTokensMonthly: z.int().nonnegative().nullable().optional(),
  apiRequestsMonthly: z.int().nonnegative().nullable().optional(),
});

export type BillingQuotas = z.infer<typeof billingQuotasSchema>;

const billingPlanVersionFields = {
  trialDays: z.int().min(0).max(3650).default(14),
  features: z.array(z.enum(LICENSE_FEATURES)).default([]),
  quotas: billingQuotasSchema.optional(),
  monthlyAmount: z.int().nonnegative().default(0).meta({ description: '月付价格（分）' }),
  yearlyAmount: z.int().nonnegative().default(0).meta({ description: '年付价格（分）' }),
  includedSeats: z.int().positive().max(1_000_000).default(20).meta({ description: '套餐包含席位数' }),
  seatUnitAmount: z.int().nonnegative().default(0).meta({ description: '超出包含席位后的单价（分/席/周期）' }),
  currency: z.string().min(1).max(8).default('CNY'),
};

export const billingPlanVersionInputSchema = z.object(billingPlanVersionFields);
export type BillingPlanVersionInput = z.infer<typeof billingPlanVersionInputSchema>;

export const createBillingPlanSchema = z
  .object({
    code: z
      .string()
      .min(2, '套餐编码至少 2 个字符')
      .max(50)
      .regex(/^[a-z][a-z0-9_-]*$/, '套餐编码只能包含小写字母、数字、下划线和短横线，且以字母开头'),
    name: z.string().min(1, '套餐名称不能为空').max(100),
    description: z.string().max(1000).optional(),
    tier: z.int().min(0).max(9999).default(0).meta({ description: '套餐等级，用于判断升降级' }),
    visibility: z.enum(BILLING_PLAN_VISIBILITIES).default('public'),
    sort: z.int().min(0).max(9999).default(0),
    remark: z.string().max(500).optional(),
  })
  .extend(billingPlanVersionInputSchema.shape);

export type CreateBillingPlanInput = z.infer<typeof createBillingPlanSchema>;

export const updateBillingPlanSchema = partialForUpdate(
  z.object({
    name: z.string().min(1).max(100),
    description: z.string().max(1000),
    tier: z.int().min(0).max(9999),
    visibility: z.enum(BILLING_PLAN_VISIBILITIES),
    status: z.enum(['enabled', 'disabled']),
    sort: z.int().min(0).max(9999),
    remark: z.string().max(500),
  }),
);

export type UpdateBillingPlanInput = z.infer<typeof updateBillingPlanSchema>;

export const createBillingSubscriptionSchema = z.object({
  tenantId: z.int().positive(),
  planCode: z.string().min(1).max(50).optional(),
  planVersionId: z.int().positive().optional(),
  interval: z.enum(BILLING_INTERVALS).default('month'),
  trialDays: z.int().min(0).max(3650).optional(),
  seats: z.int().positive().max(1_000_000).optional(),
});

export type CreateBillingSubscriptionInput = z.infer<typeof createBillingSubscriptionSchema>;

export const extendBillingSubscriptionSchema = z.object({
  days: z.int().min(1).max(3650),
});

export const cancelBillingSubscriptionSchema = z.object({
  immediate: z.boolean().default(false),
  reason: z.string().max(256).optional(),
});

export const setBillingSubscriptionStatusSchema = z.object({
  status: z.enum(['active', 'suspended']),
});

export const changeBillingPlanSchema = z.object({
  planVersionId: z.int().positive(),
  interval: z.enum(BILLING_INTERVALS).optional(),
  seats: z.int().positive().max(1_000_000).optional(),
});

export const billingChangePreviewQuerySchema = z.object({
  planVersionId: z.coerce.number().int().positive(),
  interval: z.enum(BILLING_INTERVALS).optional(),
  seats: z.coerce.number().int().positive().max(1_000_000).optional(),
});

export const payBillingInvoiceSchema = z.object({
  payMethod: z.enum(PAYMENT_CASHIER_METHODS),
});

export const markBillingInvoiceOfflinePaidSchema = z.object({
  remark: z.string().max(256).optional(),
});

export const voidBillingInvoiceSchema = z.object({
  reason: z.string().max(256).optional(),
});

export const registerWorkspaceSchema = z.object({
  username: z.string().min(2, '用户名至少 2 个字符').max(32),
  nickname: z.string().min(1, '昵称不能为空').max(32),
  email: z.email('邮箱格式不正确').max(128),
  password: z.string().min(6, '密码至少 6 个字符').max(64),
  tenantName: z.string().min(1, '租户名称不能为空').max(100),
  tenantCode: z
    .string()
    .min(2, '租户编码至少 2 个字符')
    .max(50)
    .regex(/^[a-z][a-z0-9_]*$/, '租户编码只能包含小写字母、数字和下划线，且以字母开头')
    .optional(),
  planCode: z.string().min(1, '请选择套餐').max(50),
  interval: z.enum(['month', 'year']).default('month'),
});

export type RegisterWorkspaceInput = z.infer<typeof registerWorkspaceSchema>;

export const billingSubscriptionStatusQuery = z.enum(BILLING_SUBSCRIPTION_STATUSES);
