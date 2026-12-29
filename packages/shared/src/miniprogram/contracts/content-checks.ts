import * as z from 'zod';
import { dateRangeQuery, idParam, keywordQuery, paginated, paginationQuery, queryEnum } from '../../core/api-schemas';
import { defineContract, op } from '../../core/contract';
import {
  MINIPROGRAM_CONTENT_CHECK_RESULTS,
  MINIPROGRAM_CONTENT_CHECK_RESULT_OPTIONS,
  MINIPROGRAM_CONTENT_CHECK_TARGET_TYPES,
  MINIPROGRAM_CONTENT_CHECK_TARGET_OPTIONS,
} from '../constants';
import { mediaCheckMiniprogramContentSchema, textCheckMiniprogramContentSchema } from '../validation';
import { miniprogramAccountIdQuery } from './_common';

// ─── 实体 ────────────────────────────────────────────────────────────────────

export const miniprogramContentCheckSchema = z
  .object({
    id: z.int(),
    accountId: z.int(),
    openid: z.string(),
    scene: z.int(),
    targetType: z.enum(MINIPROGRAM_CONTENT_CHECK_TARGET_TYPES),
    content: z.string().nullable().meta({ description: '文本检测内容（媒体检测为空）' }),
    mediaUrl: z.string().nullable().meta({ description: '图片 / 音频 / 视频地址' }),
    result: z.enum(MINIPROGRAM_CONTENT_CHECK_RESULTS),
    label: z.int().nullable().meta({ description: '微信内容安全命中标签' }),
    traceId: z.string().nullable().meta({ description: '异步媒体检测任务 ID，回调时用于匹配记录' }),
    errMsg: z.string().nullable(),
    callbackAt: z.string().nullable().meta({ description: '异步检测结果回调时间' }),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .meta({ id: 'MiniprogramContentCheck' });

export type MiniprogramContentCheck = z.infer<typeof miniprogramContentCheckSchema>;

// ─── 查询参数 ─────────────────────────────────────────────────────────────────

export const miniprogramContentCheckSortFields = ['createdAt'] as const;

export const miniprogramContentCheckQuery = paginationQuery.extend({
  sortBy: z.enum(miniprogramContentCheckSortFields).optional(),
  sortOrder: z.enum(['asc', 'desc']).optional(),
  ...miniprogramAccountIdQuery.shape,
  keyword: keywordQuery('openid / 内容 / traceId'),
  targetType: queryEnum(MINIPROGRAM_CONTENT_CHECK_TARGET_TYPES, {
    description: '检测对象类型；空 = 全部',
    options: MINIPROGRAM_CONTENT_CHECK_TARGET_OPTIONS,
  }),
  result: queryEnum(MINIPROGRAM_CONTENT_CHECK_RESULTS, {
    description: '检测结果；空 = 全部',
    options: MINIPROGRAM_CONTENT_CHECK_RESULT_OPTIONS,
  }),
  ...dateRangeQuery('创建时间'),
});

// ─── 契约 ────────────────────────────────────────────────────────────────────

export const miniprogramContentCheckContract = defineContract(
  '/api/miniprogram/content-checks',
  {
    list: op.get('/', {
      access: { permission: 'miniprogram:content:list' },
      query: miniprogramContentCheckQuery,
      response: paginated(miniprogramContentCheckSchema),
      summary: '内容安全检测记录',
    }),
    detail: op.get('/{id}', {
      access: { permission: 'miniprogram:content:list' },
      params: idParam,
      response: miniprogramContentCheckSchema,
      summary: '内容安全检测记录详情',
    }),
    textCheck: op.post('/text-check', {
      command: { type: 'miniprogram.content-checks.text', execution: 'durable', idempotency: 'required' },
      access: { permission: 'miniprogram:content:check' },
      audit: '发起文本内容安全检测',
      body: textCheckMiniprogramContentSchema,
      response: miniprogramContentCheckSchema,
      summary: '文本内容安全检测（同步结果落库）',
    }),
    mediaCheck: op.post('/media-check', {
      command: { type: 'miniprogram.content-checks.media', execution: 'durable', idempotency: 'required' },
      access: { permission: 'miniprogram:content:check' },
      audit: '发起媒体内容安全检测',
      body: mediaCheckMiniprogramContentSchema,
      response: miniprogramContentCheckSchema,
      summary: '媒体内容安全异步检测（结果由消息推送回写）',
    }),
  },
  { auditModule: '小程序内容安全', tags: ['小程序内容安全'] },
);
