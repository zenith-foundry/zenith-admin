import * as z from 'zod';
import { defineContract, op } from '../../core/contract';
import { miniprogramPublicLoginSchema, reportMiniprogramConsentSchema } from '../validation';
import { miniprogramAccountIdParam } from './_common';
import { miniprogramPublicPrivacySchema } from './privacy-guides';

// ─── 实体 ────────────────────────────────────────────────────────────────────

export const miniprogramLoginMemberSchema = z
  .object({
    id: z.int(),
    nickname: z.string(),
  })
  .meta({ id: 'MiniprogramLoginMember' });

export type MiniprogramLoginMember = z.infer<typeof miniprogramLoginMemberSchema>;

export const miniprogramLoginResultSchema = z
  .object({
    accessToken: z.string(),
    refreshToken: z.string(),
    member: miniprogramLoginMemberSchema,
    openid: z.string(),
    isNewUser: z.boolean(),
    isNewMember: z.boolean(),
  })
  .meta({ id: 'MiniprogramLoginResult' });

export type MiniprogramLoginResult = z.infer<typeof miniprogramLoginResultSchema>;

export const miniprogramConsentResultSchema = z
  .object({
    accountId: z.int(),
    openid: z.string(),
    templateId: z.string(),
    remainingCount: z.int(),
  })
  .meta({ id: 'MiniprogramConsentResult' });

export type MiniprogramConsentResult = z.infer<typeof miniprogramConsentResultSchema>;

// ─── 契约（小程序公开接入，无需后台登录） ─────────────────────────────────────

export const miniprogramPublicContract = defineContract(
  '/api/public/miniprogram',
  {
    login: op.post('/{accountId}/auth/login', {
      command: {
        type: 'miniprogram.public.login',
        execution: 'sync',
        idempotency: 'protocol',
        idempotencyReason: 'auth-protocol',
      },
      params: miniprogramAccountIdParam,
      body: miniprogramPublicLoginSchema,
      response: miniprogramLoginResultSchema,
      summary: '小程序登录（code 换取 openid 并签发会员令牌）',
      description: '用 wx.login 的 code 调 code2session；可选携带手机号验证 code 绑定手机号并合并已有会员。',
      public: true,
    }),
    reportConsent: op.post('/{accountId}/subscribe-consents', {
      command: {
        type: 'miniprogram.public.report-consent',
        execution: 'sync',
        idempotency: 'required',
        maxExecutionMs: 2000,
      },
      params: miniprogramAccountIdParam,
      body: reportMiniprogramConsentSchema,
      response: miniprogramConsentResultSchema,
      summary: '上报当前会员的订阅消息授权',
    }),
    privacy: op.get('/{accountId}/privacy', {
      params: miniprogramAccountIdParam,
      response: miniprogramPublicPrivacySchema,
      summary: '获取当前已发布隐私指引',
      public: true,
    }),
  },
  { tags: ['小程序公开接入'], security: 'member-bearer' },
);
