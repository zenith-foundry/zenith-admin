import * as z from 'zod';
import {
  auditFieldsSchema,
  idParam,
  keywordQuery,
  paginated,
  paginationQuery,
  queryBool,
} from '../../core/api-schemas';
import { defineContract, op } from '../../core/contract';
import {
  createMiniprogramPrivacyGuideSchema,
  miniprogramPrivacyCollectedItemSchema,
  updateMiniprogramPrivacyGuideSchema,
} from '../validation';
import { miniprogramAccountIdQuery } from './_common';

// ─── 实体 ────────────────────────────────────────────────────────────────────

export const miniprogramPrivacyGuideSchema = z
  .object({
    id: z.int(),
    accountId: z.int(),
    version: z.int().meta({ description: '同账号内递增版本号' }),
    title: z.string(),
    content: z.string().meta({ description: '隐私指引正文（纯文本 / Markdown）' }),
    collectedItems: z.array(miniprogramPrivacyCollectedItemSchema).meta({ description: '收集的个人信息项及用途' }),
    contactInfo: z.string().nullable(),
    published: z.boolean(),
    publishedAt: z.string().nullable(),
    ...auditFieldsSchema,
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .meta({ id: 'MiniprogramPrivacyGuide' });

export type MiniprogramPrivacyGuide = z.infer<typeof miniprogramPrivacyGuideSchema>;
export const miniprogramPrivacyGuideListItemSchema = miniprogramPrivacyGuideSchema
  .omit({ content: true })
  .meta({ id: 'MiniprogramPrivacyGuideListItem' });
export type MiniprogramPrivacyGuideListItem = z.infer<typeof miniprogramPrivacyGuideListItemSchema>;

export const miniprogramPublicPrivacySchema = z
  .object({
    accountId: z.int(),
    version: z.int(),
    title: z.string(),
    content: z.string(),
    collectedItems: z.array(miniprogramPrivacyCollectedItemSchema),
    contactInfo: z.string().nullable(),
    publishedAt: z.string().nullable(),
  })
  .meta({ id: 'MiniprogramPublicPrivacy' });

export type MiniprogramPublicPrivacy = z.infer<typeof miniprogramPublicPrivacySchema>;

// ─── 查询参数 ─────────────────────────────────────────────────────────────────

export const miniprogramPrivacyGuideSortFields = ['version'] as const;

export const miniprogramPrivacyGuideQuery = paginationQuery.extend({
  sortBy: z.enum(miniprogramPrivacyGuideSortFields).optional(),
  sortOrder: z.enum(['asc', 'desc']).optional(),
  ...miniprogramAccountIdQuery.shape,
  keyword: keywordQuery('标题 / 内容'),
  published: queryBool('发布状态', { labels: ['已发布', '未发布'] }),
});

// ─── 契约 ────────────────────────────────────────────────────────────────────

export const miniprogramPrivacyGuideContract = defineContract(
  '/api/miniprogram/privacy-guides',
  {
    list: op.get('/', {
      access: { permission: 'miniprogram:privacy:list' },
      query: miniprogramPrivacyGuideQuery,
      response: paginated(miniprogramPrivacyGuideListItemSchema),
      summary: '隐私指引版本列表',
    }),
    detail: op.get('/{id}', {
      access: { permission: 'miniprogram:privacy:list' },
      params: idParam,
      response: miniprogramPrivacyGuideSchema,
      summary: '隐私指引版本详情',
    }),
    create: op.post('/', {
      command: {
        type: 'miniprogram.privacy-guides.create',
        execution: 'sync',
        idempotency: 'required',
        maxExecutionMs: 2000,
      },
      access: { permission: 'miniprogram:privacy:create' },
      audit: '新增隐私指引版本',
      body: createMiniprogramPrivacyGuideSchema,
      response: miniprogramPrivacyGuideSchema,
      summary: '新增隐私指引版本',
    }),
    update: op.put('/{id}', {
      command: {
        type: 'miniprogram.privacy-guides.update',
        execution: 'sync',
        idempotency: 'required',
        maxExecutionMs: 2000,
      },
      access: { permission: 'miniprogram:privacy:update' },
      audit: '更新隐私指引版本',
      params: idParam,
      body: updateMiniprogramPrivacyGuideSchema,
      response: miniprogramPrivacyGuideSchema,
      summary: '更新隐私指引版本（仅未发布版本）',
    }),
    publish: op.post('/{id}/publish', {
      command: {
        type: 'miniprogram.privacy-guides.publish',
        execution: 'sync',
        idempotency: 'required',
        maxExecutionMs: 2000,
      },
      access: { permission: 'miniprogram:privacy:publish' },
      audit: '发布隐私指引版本',
      params: idParam,
      response: miniprogramPrivacyGuideSchema,
      summary: '发布隐私指引版本（同账号仅保留一个已发布版本）',
    }),
    remove: op.delete('/{id}', {
      command: {
        type: 'miniprogram.privacy-guides.remove',
        execution: 'sync',
        idempotency: 'required',
        maxExecutionMs: 2000,
      },
      access: { permission: 'miniprogram:privacy:delete' },
      audit: '删除隐私指引版本',
      params: idParam,
      summary: '删除隐私指引版本（已发布版本不可删除）',
    }),
  },
  { auditModule: '小程序隐私指引', tags: ['小程序隐私指引'] },
);
