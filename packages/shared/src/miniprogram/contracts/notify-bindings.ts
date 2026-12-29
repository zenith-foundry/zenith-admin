import * as z from 'zod';
import {
  auditFieldsSchema,
  entityStatusQuery,
  entityStatusSchema,
  idParam,
  keywordQuery,
  paginated,
  paginationQuery,
} from '../../core/api-schemas';
import { defineContract, op } from '../../core/contract';
import { MINIPROGRAM_SUBSCRIBE_STATES, MINIPROGRAM_SUBSCRIBE_STATE_OPTIONS } from '../constants';
import { createMiniprogramNotifyBindingSchema, updateMiniprogramNotifyBindingSchema } from '../validation';
import { miniprogramAccountIdQuery } from './_common';

// ─── 实体 ────────────────────────────────────────────────────────────────────

export const miniprogramNotifyBindingSchema = z
  .object({
    id: z.int(),
    accountId: z.int(),
    eventKey: z.string().meta({ description: '通知中心事件 key，如 member.lifecycle.expiring' }),
    templateId: z.string().meta({ description: '订阅消息模板 ID' }),
    page: z.string().nullable().meta({ description: '订阅消息跳转页面' }),
    miniprogramState: z.enum(MINIPROGRAM_SUBSCRIBE_STATES),
    dataMapping: z.record(z.string(), z.string()).meta({ description: '模板字段 key → 值模板（支持 {{事件变量}}）' }),
    status: entityStatusSchema,
    remark: z.string().nullable(),
    ...auditFieldsSchema,
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .meta({ id: 'MiniprogramNotifyBinding' });

export type MiniprogramNotifyBinding = z.infer<typeof miniprogramNotifyBindingSchema>;
export const miniprogramNotifyBindingListItemSchema = miniprogramNotifyBindingSchema
  .extend({
    templateStatus: z.enum(['enabled', 'disabled', 'missing']),
  })
  .meta({ id: 'MiniprogramNotifyBindingListItem' });
export type MiniprogramNotifyBindingListItem = z.infer<typeof miniprogramNotifyBindingListItemSchema>;

// ─── 查询参数 ─────────────────────────────────────────────────────────────────

export const miniprogramNotifyBindingSortFields = ['eventKey'] as const;

export const miniprogramNotifyBindingQuery = paginationQuery.extend({
  sortBy: z.enum(miniprogramNotifyBindingSortFields).optional(),
  sortOrder: z.enum(['asc', 'desc']).optional(),
  ...miniprogramAccountIdQuery.shape,
  keyword: keywordQuery('事件标识 / 模板 ID'),
  status: entityStatusQuery,
});

// ─── 契约 ────────────────────────────────────────────────────────────────────

export const miniprogramNotifyBindingContract = defineContract(
  '/api/miniprogram/notify-bindings',
  {
    list: op.get('/', {
      access: { permission: 'miniprogram:notify-binding:list' },
      query: miniprogramNotifyBindingQuery,
      response: paginated(miniprogramNotifyBindingListItemSchema),
      summary: '通知事件订阅消息绑定列表',
    }),
    detail: op.get('/{id}', {
      access: { permission: 'miniprogram:notify-binding:list' },
      params: idParam,
      response: miniprogramNotifyBindingSchema,
      summary: '订阅消息绑定详情',
    }),
    create: op.post('/', {
      command: {
        type: 'miniprogram.notify-bindings.create',
        execution: 'sync',
        idempotency: 'required',
        maxExecutionMs: 2000,
      },
      access: { permission: 'miniprogram:notify-binding:create' },
      audit: '新增通知中心订阅消息绑定',
      body: createMiniprogramNotifyBindingSchema,
      response: miniprogramNotifyBindingSchema,
      summary: '新增通知事件订阅消息绑定',
    }),
    update: op.put('/{id}', {
      command: {
        type: 'miniprogram.notify-bindings.update',
        execution: 'sync',
        idempotency: 'required',
        maxExecutionMs: 2000,
      },
      access: { permission: 'miniprogram:notify-binding:update' },
      audit: '更新通知中心订阅消息绑定',
      params: idParam,
      body: updateMiniprogramNotifyBindingSchema,
      response: miniprogramNotifyBindingSchema,
      summary: '更新通知事件订阅消息绑定',
    }),
    remove: op.delete('/{id}', {
      command: {
        type: 'miniprogram.notify-bindings.remove',
        execution: 'sync',
        idempotency: 'required',
        maxExecutionMs: 2000,
      },
      access: { permission: 'miniprogram:notify-binding:delete' },
      audit: '删除通知中心订阅消息绑定',
      params: idParam,
      summary: '删除通知事件订阅消息绑定',
    }),
  },
  { auditModule: '小程序订阅通知绑定', tags: ['小程序订阅通知绑定'] },
);

// 保持枚举选项被导出供前端页面复用
export const miniprogramNotifyBindingStateOptions = MINIPROGRAM_SUBSCRIBE_STATE_OPTIONS;
