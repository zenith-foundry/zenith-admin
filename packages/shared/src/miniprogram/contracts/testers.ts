import * as z from 'zod';
import { auditFieldsSchema, idParam, keywordQuery, paginated, paginationQuery } from '../../core/api-schemas';
import { defineContract, op } from '../../core/contract';
import { createMiniprogramTesterSchema } from '../validation';
import { miniprogramAccountIdQuery } from './_common';

// ─── 实体 ────────────────────────────────────────────────────────────────────

export const miniprogramTesterSchema = z
  .object({
    id: z.int(),
    accountId: z.int(),
    wechatId: z.string().meta({ description: '体验成员微信号' }),
    remark: z.string().nullable(),
    ...auditFieldsSchema,
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .meta({ id: 'MiniprogramTester' });

export type MiniprogramTester = z.infer<typeof miniprogramTesterSchema>;

// ─── 查询参数 ─────────────────────────────────────────────────────────────────

export const miniprogramTesterQuery = paginationQuery.extend({
  ...miniprogramAccountIdQuery.shape,
  keyword: keywordQuery('微信号 / 备注'),
});

// ─── 契约 ────────────────────────────────────────────────────────────────────

export const miniprogramTesterContract = defineContract(
  '/api/miniprogram/testers',
  {
    list: op.get('/', {
      access: { permission: 'miniprogram:tester:list' },
      query: miniprogramTesterQuery,
      response: paginated(miniprogramTesterSchema),
      summary: '体验成员列表',
    }),
    detail: op.get('/{id}', {
      access: { permission: 'miniprogram:tester:list' },
      params: idParam,
      response: miniprogramTesterSchema,
      summary: '体验成员详情',
    }),
    bind: op.post('/', {
      command: { type: 'miniprogram.testers.bind', execution: 'durable', idempotency: 'required' },
      access: { permission: 'miniprogram:tester:bind' },
      audit: '绑定小程序体验成员',
      body: createMiniprogramTesterSchema,
      response: miniprogramTesterSchema,
      summary: '绑定体验成员',
    }),
    unbind: op.delete('/{id}', {
      command: { type: 'miniprogram.testers.unbind', execution: 'durable', idempotency: 'required' },
      access: { permission: 'miniprogram:tester:unbind' },
      audit: '解绑小程序体验成员',
      params: idParam,
      summary: '解绑体验成员',
    }),
  },
  { auditModule: '小程序体验成员', tags: ['小程序体验成员'] },
);
