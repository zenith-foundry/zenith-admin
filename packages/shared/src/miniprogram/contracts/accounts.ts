import * as z from 'zod';
import {
  auditFieldsSchema,
  dateRangeQuery,
  entityStatusQuery,
  entityStatusSchema,
  idParam,
  keywordQuery,
  paginated,
  paginationQuery,
} from '../../core/api-schemas';
import { defineContract, op } from '../../core/contract';
import { MINIPROGRAM_ENCRYPT_MODES } from '../constants';
import { createMiniprogramAccountSchema, updateMiniprogramAccountSchema } from '../validation';

// ─── 实体 ────────────────────────────────────────────────────────────────────

export const miniprogramAccountSchema = z
  .object({
    id: z.int(),
    name: z.string(),
    appId: z.string(),
    appSecret: z.string().meta({ description: '列表中为脱敏占位；编辑详情留空，不修改原值' }),
    originalId: z.string().nullable().optional(),
    category: z.string().nullable().optional(),
    token: z.string().meta({ description: '消息推送 Token，列表中为脱敏占位' }),
    encodingAesKey: z.string().nullable().meta({ description: 'EncodingAESKey，列表中为脱敏占位' }),
    encryptMode: z.enum(MINIPROGRAM_ENCRYPT_MODES),
    isDefault: z.boolean(),
    autoCreateMember: z.boolean(),
    contentCheckEnabled: z.boolean(),
    status: entityStatusSchema,
    remark: z.string().nullable(),
    ...auditFieldsSchema,
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .meta({ id: 'MiniprogramAccount' });

export type MiniprogramAccount = z.infer<typeof miniprogramAccountSchema>;

export const miniprogramConnectionTestSchema = z
  .object({
    success: z.boolean(),
    message: z.string(),
  })
  .meta({ id: 'MiniprogramConnectionTest' });

export type MiniprogramConnectionTest = z.infer<typeof miniprogramConnectionTestSchema>;

export const miniprogramServerConfigSchema = z
  .object({
    accountId: z.int(),
    appId: z.string(),
    token: z.string(),
    encodingAesKey: z.string().nullable(),
    encryptMode: z.enum(MINIPROGRAM_ENCRYPT_MODES),
  })
  .meta({ id: 'MiniprogramServerConfig' });

export type MiniprogramServerConfig = z.infer<typeof miniprogramServerConfigSchema>;

export const miniprogramPaymentBindingConfigSchema = z
  .object({
    id: z.int(),
    name: z.string(),
    environment: z.string(),
    isDefault: z.boolean(),
  })
  .meta({ id: 'MiniprogramPaymentBindingConfig' });

export const miniprogramPaymentBindingSchema = z
  .object({
    appId: z.string(),
    matchedCount: z.int(),
    configs: z.array(miniprogramPaymentBindingConfigSchema),
  })
  .meta({ id: 'MiniprogramPaymentBinding' });

export type MiniprogramPaymentBinding = z.infer<typeof miniprogramPaymentBindingSchema>;

// ─── 查询参数 ─────────────────────────────────────────────────────────────────

export const miniprogramAccountSortFields = ['name'] as const;

export const miniprogramAccountQuery = paginationQuery.extend({
  sortBy: z.enum(miniprogramAccountSortFields).optional(),
  sortOrder: z.enum(['asc', 'desc']).optional(),
  keyword: keywordQuery('名称 / AppID / 原始 ID'),
  status: entityStatusQuery,
  ...dateRangeQuery('创建时间'),
});

// ─── 契约 ────────────────────────────────────────────────────────────────────

export const miniprogramAccountContract = defineContract(
  '/api/miniprogram/accounts',
  {
    all: op.get('/all', {
      access: {
        permission: [
          'miniprogram:account:list',
          'miniprogram:user:list',
          'miniprogram:qrcode:list',
          'miniprogram:subscribe-template:list',
          'miniprogram:subscribe-send:list',
          'miniprogram:content:list',
          'miniprogram:kf:list',
          'miniprogram:version:list',
          'miniprogram:notify-binding:list',
          'miniprogram:stats:view',
          'miniprogram:privacy:list',
        ],
      },
      response: z.array(
        miniprogramAccountSchema
          .pick({ id: true, name: true, status: true, isDefault: true })
          .meta({ id: 'MiniprogramAccountOption' }),
      ),
      summary: '查询当前可见的小程序账号选项',
    }),
    list: op.get('/', {
      access: { permission: 'miniprogram:account:list' },
      query: miniprogramAccountQuery,
      response: paginated(miniprogramAccountSchema),
      summary: '小程序账号列表',
    }),
    detail: op.get('/{id}', {
      access: { permission: 'miniprogram:account:list' },
      params: idParam,
      response: miniprogramAccountSchema,
      summary: '获取小程序账号详情',
    }),
    create: op.post('/', {
      command: {
        type: 'miniprogram.accounts.create',
        execution: 'sync',
        idempotency: 'required',
        maxExecutionMs: 2000,
      },
      access: { permission: 'miniprogram:account:create' },
      audit: { description: '创建小程序账号', recordBody: false },
      body: createMiniprogramAccountSchema,
      response: miniprogramAccountSchema,
      summary: '创建小程序账号',
    }),
    update: op.put('/{id}', {
      command: {
        type: 'miniprogram.accounts.update',
        execution: 'sync',
        idempotency: 'required',
        maxExecutionMs: 2000,
      },
      access: { permission: 'miniprogram:account:update' },
      audit: { description: '更新小程序账号', recordBody: false },
      params: idParam,
      body: updateMiniprogramAccountSchema,
      response: miniprogramAccountSchema,
      summary: '更新小程序账号',
    }),
    setDefault: op.post('/{id}/default', {
      command: {
        type: 'miniprogram.accounts.set-default',
        execution: 'sync',
        idempotency: 'required',
        maxExecutionMs: 2000,
      },
      access: { permission: 'miniprogram:account:default' },
      audit: '设为默认小程序账号',
      params: idParam,
      response: miniprogramAccountSchema
        .extend({ affectedAccountIds: z.array(z.int()) })
        .meta({ id: 'MiniprogramSetDefaultResult' }),
      summary: '设为默认小程序账号',
    }),
    testConnection: op.post('/{id}/test', {
      command: { type: 'miniprogram.accounts.test', execution: 'durable', idempotency: 'required' },
      access: { permission: 'miniprogram:account:token' },
      audit: '测试小程序账号连接',
      params: idParam,
      response: miniprogramConnectionTestSchema,
      summary: '测试小程序账号连接',
      description: '使用账号 AppID/AppSecret 向微信获取 access_token，验证凭证有效性并刷新 token 缓存。',
    }),
    serverConfig: op.get('/{id}/server-config', {
      access: { permission: 'miniprogram:account:token' },
      params: idParam,
      response: miniprogramServerConfigSchema,
      summary: '获取服务器配置（含 Token / EncodingAESKey 明文）',
      description: '拥有 miniprogram:account:token 权限时返回消息推送配置明文，列表 / 详情默认掩码。',
    }),
    paymentBinding: op.get('/{id}/payment-binding', {
      access: { permission: 'miniprogram:account:list' },
      params: idParam,
      response: miniprogramPaymentBindingSchema,
      summary: '检查微信支付渠道配置与该小程序 AppID 的绑定情况',
      description: '列出当前租户下 wechatAppId 等于该小程序 AppID 的微信支付渠道配置。',
    }),
    remove: op.delete('/{id}', {
      command: {
        type: 'miniprogram.accounts.remove',
        execution: 'sync',
        idempotency: 'required',
        maxExecutionMs: 2000,
      },
      access: { permission: 'miniprogram:account:delete' },
      audit: '删除小程序账号',
      params: idParam,
      summary: '删除小程序账号',
    }),
  },
  { auditModule: '小程序管理', tags: ['小程序管理'] },
);

export type MiniprogramAccountOption = import('../../core/contract').OutputOf<
  typeof miniprogramAccountContract.all
>[number];
