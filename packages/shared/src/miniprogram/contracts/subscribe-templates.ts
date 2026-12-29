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
import { MINIPROGRAM_SUBSCRIBE_TEMPLATE_TYPES, MINIPROGRAM_SUBSCRIBE_TEMPLATE_TYPE_OPTIONS } from '../constants';
import {
  createMiniprogramSubscribeTemplateSchema,
  miniprogramAccountIdBody,
  miniprogramSubscribeTemplateFieldSchema,
  updateMiniprogramSubscribeTemplateSchema,
} from '../validation';
import { miniprogramAccountIdQuery, miniprogramSyncResultSchema } from './_common';

// ─── 实体 ────────────────────────────────────────────────────────────────────

export const miniprogramSubscribeTemplateSchema = z
  .object({
    id: z.int(),
    accountId: z.int(),
    templateId: z.string().meta({ description: '微信订阅消息模板 ID' }),
    title: z.string(),
    type: z.enum(MINIPROGRAM_SUBSCRIBE_TEMPLATE_TYPES),
    fields: z.array(miniprogramSubscribeTemplateFieldSchema).meta({ description: '模板字段 key → 展示名映射' }),
    status: entityStatusSchema,
    remark: z.string().nullable(),
    ...auditFieldsSchema,
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .meta({ id: 'MiniprogramSubscribeTemplate' });

export type MiniprogramSubscribeTemplate = z.infer<typeof miniprogramSubscribeTemplateSchema>;

// ─── 查询参数 ─────────────────────────────────────────────────────────────────

export const miniprogramSubscribeTemplateSortFields = ['title'] as const;

export const miniprogramSubscribeTemplateQuery = paginationQuery.extend({
  sortBy: z.enum(miniprogramSubscribeTemplateSortFields).optional(),
  sortOrder: z.enum(['asc', 'desc']).optional(),
  ...miniprogramAccountIdQuery.shape,
  keyword: keywordQuery('模板标题 / 模板 ID'),
  type: queryEnum(MINIPROGRAM_SUBSCRIBE_TEMPLATE_TYPES, {
    description: '模板类型；空 = 全部',
    options: MINIPROGRAM_SUBSCRIBE_TEMPLATE_TYPE_OPTIONS,
  }),
  status: entityStatusQuery,
});

// ─── 契约 ────────────────────────────────────────────────────────────────────

export const miniprogramSubscribeTemplateContract = defineContract(
  '/api/miniprogram/subscribe-templates',
  {
    list: op.get('/', {
      access: { permission: 'miniprogram:subscribe-template:list' },
      query: miniprogramSubscribeTemplateQuery,
      response: paginated(miniprogramSubscribeTemplateSchema),
      summary: '订阅消息模板列表',
    }),
    detail: op.get('/{id}', {
      access: { permission: 'miniprogram:subscribe-template:list' },
      params: idParam,
      response: miniprogramSubscribeTemplateSchema,
      summary: '订阅消息模板详情',
    }),
    create: op.post('/', {
      command: {
        type: 'miniprogram.subscribe-templates.create',
        execution: 'sync',
        idempotency: 'required',
        maxExecutionMs: 2000,
      },
      access: { permission: 'miniprogram:subscribe-template:create' },
      audit: '新增订阅消息模板',
      body: createMiniprogramSubscribeTemplateSchema,
      response: miniprogramSubscribeTemplateSchema,
      summary: '新增订阅消息模板',
    }),
    update: op.put('/{id}', {
      command: {
        type: 'miniprogram.subscribe-templates.update',
        execution: 'sync',
        idempotency: 'required',
        maxExecutionMs: 2000,
      },
      access: { permission: 'miniprogram:subscribe-template:update' },
      audit: '更新订阅消息模板',
      params: idParam,
      body: updateMiniprogramSubscribeTemplateSchema,
      response: miniprogramSubscribeTemplateSchema,
      summary: '更新订阅消息模板',
    }),
    sync: op.post('/sync', {
      command: { type: 'miniprogram.subscribe-templates.sync', execution: 'durable', idempotency: 'required' },
      access: { permission: 'miniprogram:subscribe-template:sync' },
      audit: '同步订阅消息模板',
      body: miniprogramAccountIdBody,
      response: miniprogramSyncResultSchema,
      summary: '从微信同步订阅消息模板',
    }),
    remove: op.delete('/{id}', {
      command: {
        type: 'miniprogram.subscribe-templates.remove',
        execution: 'sync',
        idempotency: 'required',
        maxExecutionMs: 2000,
      },
      access: { permission: 'miniprogram:subscribe-template:delete' },
      audit: '删除订阅消息模板',
      params: idParam,
      summary: '删除订阅消息模板',
    }),
  },
  { auditModule: '订阅消息模板', tags: ['订阅消息模板'] },
);
