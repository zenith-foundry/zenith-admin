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
import { sensitive } from '../../core/sensitive';
import { MINIPROGRAM_USER_STATUSES, MINIPROGRAM_USER_STATUS_OPTIONS } from '../constants';
import { bindMiniprogramUserMemberSchema, updateMiniprogramUserSchema } from '../validation';
import { miniprogramAccountIdQuery } from './_common';

// ─── 实体 ────────────────────────────────────────────────────────────────────

export const miniprogramUserSchema = z
  .object({
    id: z.int(),
    accountId: z.int(),
    openid: z.string(),
    unionid: z.string().nullable(),
    memberId: z.int().nullable(),
    phone: sensitive(z.string().nullable(), 'phone'),
    nickname: z.string().nullable(),
    avatarUrl: z.string().nullable(),
    sex: z.int(),
    city: z.string().nullable(),
    province: z.string().nullable(),
    country: z.string().nullable(),
    language: z.string().nullable(),
    status: z.enum(MINIPROGRAM_USER_STATUSES),
    remark: z.string().nullable(),
    lastLoginAt: z.string().nullable(),
    lastActiveAt: z.string().nullable(),
    ...auditFieldsSchema,
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .meta({ id: 'MiniprogramUser' });

export type MiniprogramUser = z.infer<typeof miniprogramUserSchema>;

// ─── 查询参数 ─────────────────────────────────────────────────────────────────

export const miniprogramUserSortFields = ['nickname'] as const;

export const miniprogramUserQuery = paginationQuery.extend({
  sortBy: z.enum(miniprogramUserSortFields).optional(),
  sortOrder: z.enum(['asc', 'desc']).optional(),
  ...miniprogramAccountIdQuery.shape,
  keyword: keywordQuery('openid / 昵称 / 手机号'),
  status: queryEnum(MINIPROGRAM_USER_STATUSES, {
    description: '用户状态；空 = 全部',
    options: MINIPROGRAM_USER_STATUS_OPTIONS,
  }),
  ...dateRangeQuery('创建时间'),
});

// ─── 契约 ────────────────────────────────────────────────────────────────────

export const miniprogramUserContract = defineContract(
  '/api/miniprogram/users',
  {
    list: op.get('/', {
      access: { permission: 'miniprogram:user:list' },
      query: miniprogramUserQuery,
      response: paginated(miniprogramUserSchema),
      summary: '小程序用户列表',
    }),
    detail: op.get('/{id}', {
      access: { permission: 'miniprogram:user:list' },
      params: idParam,
      response: miniprogramUserSchema,
      summary: '小程序用户详情',
    }),
    update: op.put('/{id}', {
      command: { type: 'miniprogram.users.update', execution: 'sync', idempotency: 'required', maxExecutionMs: 2000 },
      access: { permission: 'miniprogram:user:update' },
      audit: '更新小程序用户',
      params: idParam,
      body: updateMiniprogramUserSchema,
      response: miniprogramUserSchema,
      summary: '更新小程序用户（状态 / 备注）',
    }),
    bindMember: op.post('/{id}/member', {
      command: {
        type: 'miniprogram.users.bind-member',
        execution: 'sync',
        idempotency: 'required',
        maxExecutionMs: 2000,
      },
      access: { permission: 'miniprogram:user:bind' },
      audit: '绑定小程序用户会员',
      params: idParam,
      body: bindMiniprogramUserMemberSchema,
      response: miniprogramUserSchema,
      summary: '绑定小程序用户到会员',
    }),
  },
  { auditModule: '小程序用户', tags: ['小程序用户'] },
);
