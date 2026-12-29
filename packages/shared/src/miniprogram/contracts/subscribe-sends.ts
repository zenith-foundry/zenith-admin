import * as z from 'zod';
import { dateRangeQuery, keywordQuery, paginated, paginationQuery, queryEnum } from '../../core/api-schemas';
import { defineContract, op } from '../../core/contract';
import { MINIPROGRAM_SUBSCRIBE_SEND_STATUSES, MINIPROGRAM_SUBSCRIBE_SEND_STATUS_OPTIONS } from '../constants';
import { sendMiniprogramSubscribeSchema } from '../validation';
import { miniprogramAccountIdQuery } from './_common';

// ─── 实体 ────────────────────────────────────────────────────────────────────

export const miniprogramSubscribeSendSchema = z
  .object({
    id: z.int(),
    accountId: z.int(),
    templateId: z.string(),
    openid: z.string(),
    page: z.string().nullable(),
    data: z.record(z.string(), z.unknown()).nullable(),
    status: z.enum(MINIPROGRAM_SUBSCRIBE_SEND_STATUSES),
    errcode: z.int().nullable(),
    errMsg: z.string().nullable(),
    createdAt: z.string(),
  })
  .meta({ id: 'MiniprogramSubscribeSend' });

export type MiniprogramSubscribeSend = z.infer<typeof miniprogramSubscribeSendSchema>;
export const miniprogramSubscribeSendListItemSchema = miniprogramSubscribeSendSchema
  .omit({ data: true })
  .meta({ id: 'MiniprogramSubscribeSendListItem' });
export type MiniprogramSubscribeSendListItem = z.infer<typeof miniprogramSubscribeSendListItemSchema>;

// ─── 查询参数 ─────────────────────────────────────────────────────────────────

export const miniprogramSubscribeSendSortFields = ['createdAt'] as const;

export const miniprogramSubscribeSendQuery = paginationQuery.extend({
  sortBy: z.enum(miniprogramSubscribeSendSortFields).optional(),
  sortOrder: z.enum(['asc', 'desc']).optional(),
  ...miniprogramAccountIdQuery.shape,
  keyword: keywordQuery('openid / 模板 ID'),
  status: queryEnum(MINIPROGRAM_SUBSCRIBE_SEND_STATUSES, {
    description: '发送状态；空 = 全部',
    options: MINIPROGRAM_SUBSCRIBE_SEND_STATUS_OPTIONS,
  }),
  ...dateRangeQuery('发送时间'),
});

// ─── 契约 ────────────────────────────────────────────────────────────────────

export const miniprogramSubscribeSendContract = defineContract(
  '/api/miniprogram/subscribe-sends',
  {
    list: op.get('/', {
      access: { permission: 'miniprogram:subscribe-send:list' },
      query: miniprogramSubscribeSendQuery,
      response: paginated(miniprogramSubscribeSendListItemSchema),
      summary: '订阅消息发送记录',
    }),
    send: op.post('/send', {
      command: { type: 'miniprogram.subscribe-sends.send', execution: 'durable', idempotency: 'required' },
      access: { permission: 'miniprogram:subscribe-send:send' },
      audit: '发送订阅消息',
      body: sendMiniprogramSubscribeSchema,
      response: miniprogramSubscribeSendSchema,
      summary: '发送订阅消息',
    }),
  },
  { auditModule: '订阅消息发送', tags: ['订阅消息发送'] },
);
