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
  MINIPROGRAM_KF_SESSION_STATUSES,
  MINIPROGRAM_KF_SESSION_STATUS_OPTIONS,
  MINIPROGRAM_MESSAGE_DIRECTIONS,
  MINIPROGRAM_MESSAGE_TYPES,
} from '../constants';
import { replyMiniprogramKfSchema } from '../validation';
import { miniprogramAccountIdQuery } from './_common';

// ─── 实体 ────────────────────────────────────────────────────────────────────

export const miniprogramMessageStatusSchema = z.enum(['received', 'sent', 'failed']);

export const miniprogramKfSessionSchema = z
  .object({
    id: z.int(),
    accountId: z.int(),
    openid: z.string(),
    status: z.enum(MINIPROGRAM_KF_SESSION_STATUSES),
    unreadCount: z.int().meta({ description: '未读用户消息数' }),
    lastMessageAt: z.string().nullable(),
    ...auditFieldsSchema,
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .meta({ id: 'MiniprogramKfSession' });

export type MiniprogramKfSession = z.infer<typeof miniprogramKfSessionSchema>;

export const miniprogramMessageSchema = z
  .object({
    id: z.int(),
    accountId: z.int(),
    sessionId: z.int(),
    openid: z.string(),
    direction: z.enum(MINIPROGRAM_MESSAGE_DIRECTIONS),
    msgType: z.enum(MINIPROGRAM_MESSAGE_TYPES),
    content: z.string().nullable(),
    status: miniprogramMessageStatusSchema,
    errMsg: z.string().nullable(),
    createdAt: z.string(),
  })
  .meta({ id: 'MiniprogramMessage' });

export type MiniprogramMessage = z.infer<typeof miniprogramMessageSchema>;

// ─── 查询参数 ─────────────────────────────────────────────────────────────────

export const miniprogramKfSessionSortFields = ['lastMessageAt'] as const;

export const miniprogramKfSessionQuery = paginationQuery.extend({
  sortBy: z.enum(miniprogramKfSessionSortFields).optional(),
  sortOrder: z.enum(['asc', 'desc']).optional(),
  ...miniprogramAccountIdQuery.shape,
  keyword: keywordQuery('openid'),
  status: queryEnum(MINIPROGRAM_KF_SESSION_STATUSES, {
    description: '会话状态；空 = 全部',
    options: MINIPROGRAM_KF_SESSION_STATUS_OPTIONS,
  }),
});

// ─── 契约 ────────────────────────────────────────────────────────────────────

export const miniprogramKfSessionContract = defineContract(
  '/api/miniprogram/kf-sessions',
  {
    list: op.get('/', {
      access: { permission: 'miniprogram:kf:list' },
      query: miniprogramKfSessionQuery,
      response: paginated(miniprogramKfSessionSchema),
      summary: '小程序客服会话列表',
    }),
    detail: op.get('/{id}', {
      access: { permission: 'miniprogram:kf:list' },
      params: idParam,
      response: miniprogramKfSessionSchema,
      summary: '小程序客服会话详情',
    }),
    messages: op.get('/{id}/messages', {
      access: { permission: 'miniprogram:kf:list' },
      params: idParam,
      query: paginationQuery,
      response: paginated(miniprogramMessageSchema),
      summary: '客服会话消息列表',
    }),
    reply: op.post('/{id}/messages', {
      command: { type: 'miniprogram.kf.reply', execution: 'durable', idempotency: 'required' },
      access: { permission: 'miniprogram:kf:reply' },
      audit: '回复小程序客服消息',
      params: idParam,
      body: replyMiniprogramKfSchema,
      response: miniprogramMessageSchema,
      summary: '回复客服会话（文本消息）',
    }),
    close: op.post('/{id}/close', {
      command: { type: 'miniprogram.kf.close', execution: 'sync', idempotency: 'required', maxExecutionMs: 2000 },
      access: { permission: 'miniprogram:kf:close' },
      audit: '关闭小程序客服会话',
      params: idParam,
      response: miniprogramKfSessionSchema,
      summary: '关闭客服会话',
    }),
  },
  { auditModule: '小程序客服会话', tags: ['小程序客服会话'] },
);
