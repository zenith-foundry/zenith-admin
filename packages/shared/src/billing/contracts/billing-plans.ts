import * as z from 'zod';
import {
  auditFieldsSchema,
  entityStatusQuery,
  entityStatusSchema,
  idParam,
  keywordQuery,
  paginated,
  paginationQuery,
  queryEnum,
} from '../../core/api-schemas';
import { defineContract, op } from '../../core/contract';
import { BILLING_INTERVALS, BILLING_PLAN_VISIBILITIES, BILLING_PLAN_VISIBILITY_OPTIONS } from '../constants';
import { billingQuotasSchema } from '../validation';
import { billingPlanVersionInputSchema, createBillingPlanSchema, updateBillingPlanSchema } from '../validation';

export const billingPlanVersionSchema = z
  .object({
    id: z.int(),
    version: z.int(),
    status: z.enum(['draft', 'published', 'retired']),
    trialDays: z.int(),
    features: z.array(z.string()),
    quotas: billingQuotasSchema.nullable().optional(),
    monthlyAmount: z.int().meta({ description: '月付价格（分）' }),
    yearlyAmount: z.int().meta({ description: '年付价格（分）' }),
    includedSeats: z.int(),
    seatUnitAmount: z.int(),
    currency: z.string(),
    publishedAt: z.string().nullable().optional(),
  })
  .meta({ id: 'BillingPlanVersion' });

export type BillingPlanVersion = z.infer<typeof billingPlanVersionSchema>;

export const billingPlanSchema = z
  .object({
    id: z.int(),
    code: z.string(),
    name: z.string(),
    description: z.string().nullable().optional(),
    tier: z.int(),
    visibility: z.enum(BILLING_PLAN_VISIBILITIES),
    status: entityStatusSchema,
    sort: z.int(),
    remark: z.string().nullable().optional(),
    currentVersion: billingPlanVersionSchema.nullable().optional(),
    versionCount: z.int().optional(),
    ...auditFieldsSchema,
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .meta({ id: 'BillingPlan' });

export type BillingPlan = z.infer<typeof billingPlanSchema>;

export const billingPlanPublicSchema = z
  .object({
    id: z.int(),
    code: z.string(),
    name: z.string(),
    description: z.string().nullable().optional(),
    tier: z.int(),
    version: billingPlanVersionSchema,
  })
  .meta({ id: 'BillingPlanPublic' });

export type BillingPlanPublic = z.infer<typeof billingPlanPublicSchema>;

export const billingPlanListQuery = paginationQuery.extend({
  keyword: keywordQuery('套餐名称 / 编码'),
  status: entityStatusQuery,
  visibility: queryEnum(BILLING_PLAN_VISIBILITIES, { options: BILLING_PLAN_VISIBILITY_OPTIONS }),
});

export const billingPlanContract = defineContract(
  '/api/billing/plans',
  {
    list: op.get('/', {
      access: { permission: 'billing:plan:list', platformOnly: true },
      query: billingPlanListQuery,
      response: paginated(billingPlanSchema),
      summary: '计费套餐列表',
    }),
    detail: op.get('/{id}', {
      access: { permission: 'billing:plan:list', platformOnly: true },
      params: idParam,
      response: billingPlanSchema,
      summary: '计费套餐详情',
    }),
    create: op.post('/', {
      command: { type: 'billing.plans.create', execution: 'sync', idempotency: 'required', maxExecutionMs: 2000 },
      access: { permission: 'billing:plan:create', platformOnly: true },
      audit: '创建计费套餐',
      body: createBillingPlanSchema,
      response: billingPlanSchema,
      summary: '创建计费套餐',
    }),
    update: op.put('/{id}', {
      command: { type: 'billing.plans.update', execution: 'sync', idempotency: 'required', maxExecutionMs: 2000 },
      access: { permission: 'billing:plan:update', platformOnly: true },
      audit: '更新计费套餐',
      params: idParam,
      body: updateBillingPlanSchema,
      response: billingPlanSchema,
      summary: '更新计费套餐',
    }),
    publishVersion: op.post('/{id}/versions', {
      command: {
        type: 'billing.plans.publish-version',
        execution: 'sync',
        idempotency: 'required',
        maxExecutionMs: 2000,
      },
      access: { permission: 'billing:plan:publish', platformOnly: true },
      audit: '发布计费套餐版本',
      params: idParam,
      body: billingPlanVersionInputSchema,
      response: billingPlanSchema,
      summary: '发布新套餐版本',
    }),
    remove: op.delete('/{id}', {
      command: { type: 'billing.plans.remove', execution: 'sync', idempotency: 'required', maxExecutionMs: 2000 },
      access: { permission: 'billing:plan:delete', platformOnly: true },
      audit: '删除计费套餐',
      params: idParam,
      summary: '删除计费套餐',
    }),
  },
  { auditModule: '计费套餐', tags: ['计费中心'] },
);

export const billingPublicContract = defineContract(
  '/api/public/billing',
  {
    plans: op.get('/plans', {
      public: true,
      response: z.array(billingPlanPublicSchema),
      summary: '公开计费套餐列表',
    }),
  },
  { tags: ['计费中心'] },
);

export const billingIntervalOptionSchema = z.object({
  interval: z.enum(BILLING_INTERVALS),
});
