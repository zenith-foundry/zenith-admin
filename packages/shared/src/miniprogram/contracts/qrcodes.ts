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
import { MINIPROGRAM_QRCODE_ENVS, MINIPROGRAM_QRCODE_ENV_OPTIONS } from '../constants';
import { createMiniprogramQrcodeSchema } from '../validation';
import { miniprogramAccountIdQuery } from './_common';

// ─── 实体 ────────────────────────────────────────────────────────────────────

export const miniprogramQrcodeSchema = z
  .object({
    id: z.int(),
    accountId: z.int(),
    name: z.string(),
    scene: z.string().meta({ description: '小程序码 scene 参数' }),
    page: z.string().nullable().meta({ description: '打开的小程序页面路径' }),
    envVersion: z.enum(MINIPROGRAM_QRCODE_ENVS),
    width: z.int(),
    scanCount: z.int().meta({ description: '扫码次数' }),
    ...auditFieldsSchema,
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .meta({ id: 'MiniprogramQrcode' });

export type MiniprogramQrcode = z.infer<typeof miniprogramQrcodeSchema>;

export const miniprogramQrcodeImageSchema = z
  .object({
    base64: z.string(),
    contentType: z.string(),
  })
  .meta({ id: 'MiniprogramQrcodeImage' });

export type MiniprogramQrcodeImage = z.infer<typeof miniprogramQrcodeImageSchema>;

// ─── 查询参数 ─────────────────────────────────────────────────────────────────

export const miniprogramQrcodeSortFields = ['name'] as const;

export const miniprogramQrcodeQuery = paginationQuery.extend({
  sortBy: z.enum(miniprogramQrcodeSortFields).optional(),
  sortOrder: z.enum(['asc', 'desc']).optional(),
  ...miniprogramAccountIdQuery.shape,
  keyword: keywordQuery('名称 / 场景值'),
  envVersion: queryEnum(MINIPROGRAM_QRCODE_ENVS, {
    description: '二维码版本；空 = 全部',
    options: MINIPROGRAM_QRCODE_ENV_OPTIONS,
  }),
  ...dateRangeQuery('创建时间'),
});

// ─── 契约 ────────────────────────────────────────────────────────────────────

export const miniprogramQrcodeContract = defineContract(
  '/api/miniprogram/qrcodes',
  {
    list: op.get('/', {
      access: { permission: 'miniprogram:qrcode:list' },
      query: miniprogramQrcodeQuery,
      response: paginated(miniprogramQrcodeSchema),
      summary: '小程序码列表',
    }),
    detail: op.get('/{id}', {
      access: { permission: 'miniprogram:qrcode:list' },
      params: idParam,
      response: miniprogramQrcodeSchema,
      summary: '小程序码详情',
    }),
    image: op.get('/{id}/image', {
      access: { permission: 'miniprogram:qrcode:list' },
      params: idParam,
      response: miniprogramQrcodeImageSchema,
      summary: '获取小程序码图片',
    }),
    create: op.post('/', {
      command: { type: 'miniprogram.qrcodes.create', execution: 'durable', idempotency: 'required' },
      access: { permission: 'miniprogram:qrcode:create' },
      audit: '生成小程序码',
      body: createMiniprogramQrcodeSchema,
      response: miniprogramQrcodeSchema,
      summary: '生成小程序码',
    }),
    remove: op.delete('/{id}', {
      command: { type: 'miniprogram.qrcodes.remove', execution: 'sync', idempotency: 'required', maxExecutionMs: 2000 },
      access: { permission: 'miniprogram:qrcode:delete' },
      audit: '删除小程序码',
      params: idParam,
      summary: '删除小程序码',
    }),
  },
  { auditModule: '小程序码', tags: ['小程序码'] },
);
