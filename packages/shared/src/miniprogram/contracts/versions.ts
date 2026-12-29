import * as z from 'zod';
import {
  auditFieldsSchema,
  dateRangeQuery,
  idParam,
  keywordQuery,
  paginated,
  paginationQuery,
  queryEnum,
} from '../../core/api-schemas';
import { defineContract, op } from '../../core/contract';
import {
  MINIPROGRAM_AUDIT_STATUSES,
  MINIPROGRAM_AUDIT_STATUS_OPTIONS,
  MINIPROGRAM_RELEASE_STATUSES,
  MINIPROGRAM_RELEASE_STATUS_OPTIONS,
} from '../constants';
import {
  createMiniprogramVersionSchema,
  grayReleaseMiniprogramVersionSchema,
  rollbackMiniprogramVersionSchema,
} from '../validation';
import { miniprogramAccountIdParam, miniprogramAccountIdQuery } from './_common';

// ─── 实体 ────────────────────────────────────────────────────────────────────

export const miniprogramGrayPlanSchema = z
  .object({
    grayPercentage: z.int(),
    supportDebugerFirst: z.boolean().optional(),
    supportExperiencerFirst: z.boolean().optional(),
  })
  .meta({ id: 'MiniprogramGrayPlan' });

export type MiniprogramGrayPlan = z.infer<typeof miniprogramGrayPlanSchema>;

export const miniprogramVersionSchema = z
  .object({
    id: z.int(),
    accountId: z.int(),
    version: z.string().meta({ description: '代码版本号（由 CI / 微信开发者工具上传时指定）' }),
    description: z.string().nullable(),
    auditId: z.string().nullable().meta({ description: '微信审核单号' }),
    auditStatus: z.enum(MINIPROGRAM_AUDIT_STATUSES),
    auditReason: z.string().nullable(),
    releaseStatus: z.enum(MINIPROGRAM_RELEASE_STATUSES),
    isOnline: z.boolean(),
    grayPlan: miniprogramGrayPlanSchema.nullable(),
    submittedAt: z.string().nullable(),
    auditedAt: z.string().nullable(),
    releasedAt: z.string().nullable(),
    ...auditFieldsSchema,
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .meta({ id: 'MiniprogramVersion' });

export type MiniprogramVersion = z.infer<typeof miniprogramVersionSchema>;

// ─── 查询参数 ─────────────────────────────────────────────────────────────────

export const miniprogramVersionSortFields = ['createdAt'] as const;

export const miniprogramVersionQuery = paginationQuery.extend({
  sortBy: z.enum(miniprogramVersionSortFields).optional(),
  sortOrder: z.enum(['asc', 'desc']).optional(),
  ...miniprogramAccountIdQuery.shape,
  keyword: keywordQuery('版本号 / 描述'),
  auditStatus: queryEnum(MINIPROGRAM_AUDIT_STATUSES, {
    description: '审核状态；空 = 全部',
    options: MINIPROGRAM_AUDIT_STATUS_OPTIONS,
  }),
  releaseStatus: queryEnum(MINIPROGRAM_RELEASE_STATUSES, {
    description: '发布状态；空 = 全部',
    options: MINIPROGRAM_RELEASE_STATUS_OPTIONS,
  }),
  ...dateRangeQuery('创建时间'),
});

// ─── 契约 ────────────────────────────────────────────────────────────────────

export const miniprogramVersionContract = defineContract(
  '/api/miniprogram/versions',
  {
    list: op.get('/', {
      access: { permission: 'miniprogram:version:list' },
      query: miniprogramVersionQuery,
      response: paginated(miniprogramVersionSchema),
      summary: '小程序版本列表',
    }),
    detail: op.get('/{id}', {
      access: { permission: 'miniprogram:version:list' },
      params: idParam,
      response: miniprogramVersionSchema,
      summary: '小程序版本详情',
    }),
    create: op.post('/', {
      command: {
        type: 'miniprogram.versions.create',
        execution: 'sync',
        idempotency: 'required',
        maxExecutionMs: 2000,
      },
      access: { permission: 'miniprogram:version:create' },
      audit: '登记小程序版本',
      body: createMiniprogramVersionSchema,
      response: miniprogramVersionSchema,
      summary: '登记小程序版本（代码上传由 CI 完成）',
    }),
    submitAudit: op.post('/{id}/submit-audit', {
      command: { type: 'miniprogram.versions.submit-audit', execution: 'durable', idempotency: 'required' },
      access: { permission: 'miniprogram:version:audit' },
      audit: '提交小程序审核',
      params: idParam,
      response: miniprogramVersionSchema,
      summary: '提交审核',
    }),
    cancelAudit: op.post('/{id}/cancel-audit', {
      command: { type: 'miniprogram.versions.cancel-audit', execution: 'durable', idempotency: 'required' },
      access: { permission: 'miniprogram:version:audit' },
      audit: '撤回小程序审核',
      params: idParam,
      response: miniprogramVersionSchema,
      summary: '撤回审核',
    }),
    syncAudit: op.post('/{id}/sync-audit', {
      command: { type: 'miniprogram.versions.sync-audit', execution: 'durable', idempotency: 'required' },
      access: { permission: 'miniprogram:version:audit' },
      audit: '同步小程序审核状态',
      params: idParam,
      response: miniprogramVersionSchema,
      summary: '同步审核状态',
    }),
    release: op.post('/{id}/release', {
      command: { type: 'miniprogram.versions.release', execution: 'durable', idempotency: 'required' },
      access: { permission: 'miniprogram:version:release' },
      audit: '发布小程序版本',
      params: idParam,
      response: miniprogramVersionSchema,
      summary: '发布已通过审核的版本',
    }),
    grayRelease: op.post('/{id}/gray-release', {
      command: { type: 'miniprogram.versions.gray-release', execution: 'durable', idempotency: 'required' },
      access: { permission: 'miniprogram:version:release' },
      audit: '灰度发布小程序版本',
      params: idParam,
      body: grayReleaseMiniprogramVersionSchema,
      response: miniprogramVersionSchema,
      summary: '分阶段（灰度）发布',
    }),
    revertGray: op.post('/{id}/revert-gray', {
      command: { type: 'miniprogram.versions.revert-gray', execution: 'durable', idempotency: 'required' },
      access: { permission: 'miniprogram:version:release' },
      audit: '取消小程序灰度发布',
      params: idParam,
      response: miniprogramVersionSchema,
      summary: '取消分阶段发布',
    }),
    rollback: op.post('/{id}/rollback', {
      command: { type: 'miniprogram.versions.rollback', execution: 'durable', idempotency: 'required' },
      access: { permission: 'miniprogram:version:release' },
      audit: '回退小程序线上版本',
      params: idParam,
      body: rollbackMiniprogramVersionSchema,
      response: miniprogramVersionSchema,
      summary: '回退线上版本',
    }),
    syncOnline: op.post('/accounts/{accountId}/sync-online', {
      command: { type: 'miniprogram.versions.sync-online', execution: 'durable', idempotency: 'required' },
      access: { permission: 'miniprogram:version:release' },
      audit: '同步小程序线上版本',
      params: miniprogramAccountIdParam,
      response: z
        .object({ accountId: z.int(), onlineVersion: z.string().nullable() })
        .meta({ id: 'MiniprogramOnlineVersion' }),
      summary: '同步小程序线上版本',
    }),
    remove: op.delete('/{id}', {
      command: {
        type: 'miniprogram.versions.remove',
        execution: 'sync',
        idempotency: 'required',
        maxExecutionMs: 2000,
      },
      access: { permission: 'miniprogram:version:delete' },
      audit: '删除小程序版本',
      params: idParam,
      summary: '删除小程序版本（已发布 / 灰度中的版本不可删除）',
    }),
  },
  { auditModule: '小程序版本', tags: ['小程序版本'] },
);
