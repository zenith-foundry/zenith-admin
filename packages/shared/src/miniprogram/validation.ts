import * as z from 'zod';
import { entityStatusSchema } from '../core/api-schemas';
import { partialForUpdate } from '../core/validation';
import {
  MINIPROGRAM_ENCRYPT_MODES,
  MINIPROGRAM_QRCODE_ENVS,
  MINIPROGRAM_SUBSCRIBE_STATES,
  MINIPROGRAM_SUBSCRIBE_TEMPLATE_TYPES,
  MINIPROGRAM_USER_STATUSES,
} from './constants';

/** 微信消息加解密密钥：43 字符 Base64 */
export function isValidMiniprogramEncodingAesKey(value: string | null | undefined): boolean {
  return !!value && /^[A-Za-z0-9+/]{43}={0,2}$/.test(value) && value.replace(/=+$/, '').length === 43;
}

const httpUrlOrPath = (value: string) => /^https?:\/\//i.test(value) || value.startsWith('/');

/** 仅携带所属小程序账号的请求体（同步 / 测试等按账号触发的操作） */
export const miniprogramAccountIdBody = z.object({
  accountId: z.number().int().positive(),
});

export type MiniprogramAccountIdInput = z.infer<typeof miniprogramAccountIdBody>;

// ─── 账号 ─────────────────────────────────────────────────────────────────────

export const createMiniprogramAccountSchema = z
  .object({
    name: z.string().min(1, '小程序名称不能为空').max(100),
    appId: z.string().min(1, 'AppID 不能为空').max(64),
    appSecret: z.string().min(1, 'AppSecret 不能为空').max(128),
    originalId: z.string().max(100).optional(),
    category: z.string().max(100).optional(),
    token: z
      .string()
      .min(1, 'Token 不能为空')
      .max(64)
      .regex(/^[A-Za-z0-9]+$/, 'Token 只能包含字母和数字'),
    encodingAesKey: z.preprocess((v) => (v === '' || v == null ? undefined : v), z.string().max(64).optional()),
    encryptMode: z.enum(MINIPROGRAM_ENCRYPT_MODES).default('plaintext'),
    isDefault: z.boolean().default(false),
    autoCreateMember: z.boolean().default(false),
    contentCheckEnabled: z.boolean().default(false),
    status: entityStatusSchema.default('enabled'),
    remark: z.string().max(500).optional(),
  })
  .refine((d) => d.encryptMode === 'plaintext' || isValidMiniprogramEncodingAesKey(d.encodingAesKey), {
    message: '兼容/安全模式下 EncodingAESKey 必须为 43 字符',
    path: ['encodingAesKey'],
  });

export const updateMiniprogramAccountSchema = partialForUpdate(createMiniprogramAccountSchema).extend({
  appSecret: z.string().max(128).optional(),
  token: z
    .union([
      z
        .string()
        .max(64)
        .regex(/^[A-Za-z0-9]+$/, 'Token 只能包含字母和数字'),
      z.literal('******'),
    ])
    .optional(),
});

export type CreateMiniprogramAccountInput = z.infer<typeof createMiniprogramAccountSchema>;

export type UpdateMiniprogramAccountInput = z.infer<typeof updateMiniprogramAccountSchema>;

// ─── 用户 ─────────────────────────────────────────────────────────────────────

export const updateMiniprogramUserSchema = z.object({
  status: z.enum(MINIPROGRAM_USER_STATUSES).optional(),
  remark: z.string().max(200).optional(),
});

export type UpdateMiniprogramUserInput = z.infer<typeof updateMiniprogramUserSchema>;

export const bindMiniprogramUserMemberSchema = z.object({
  memberId: z.number().int().positive(),
});

export type BindMiniprogramUserMemberInput = z.infer<typeof bindMiniprogramUserMemberSchema>;

// ─── 小程序码 ─────────────────────────────────────────────────────────────────

export const createMiniprogramQrcodeSchema = z.object({
  accountId: z.number().int().positive(),
  name: z.string().min(1, '名称不能为空').max(100),
  scene: z
    .string()
    .min(1, '场景值不能为空')
    .max(32, '场景值最多 32 个字符')
    .regex(/^[A-Za-z0-9_\-]+$/, '场景值只能包含字母、数字、下划线和短横线'),
  page: z.string().max(256).optional(),
  envVersion: z.enum(MINIPROGRAM_QRCODE_ENVS).default('release'),
  width: z.number().int().min(280, '宽度不能小于 280').max(1280, '宽度不能大于 1280').default(430),
});

export type CreateMiniprogramQrcodeInput = z.infer<typeof createMiniprogramQrcodeSchema>;

// ─── 订阅消息模板 ─────────────────────────────────────────────────────────────

export const miniprogramSubscribeTemplateFieldSchema = z.object({
  key: z.string().min(1).max(64),
  label: z.string().min(1).max(64),
});

export type MiniprogramSubscribeTemplateField = z.infer<typeof miniprogramSubscribeTemplateFieldSchema>;

export const createMiniprogramSubscribeTemplateSchema = z.object({
  accountId: z.number().int().positive(),
  templateId: z.string().min(1, '模板 ID 不能为空').max(128),
  title: z.string().min(1, '模板标题不能为空').max(128),
  type: z.enum(MINIPROGRAM_SUBSCRIBE_TEMPLATE_TYPES).default('once'),
  fields: z.array(miniprogramSubscribeTemplateFieldSchema).max(20).default([]),
  status: entityStatusSchema.default('enabled'),
  remark: z.string().max(500).optional(),
});

export const updateMiniprogramSubscribeTemplateSchema = partialForUpdate(
  createMiniprogramSubscribeTemplateSchema.omit({ accountId: true, templateId: true }),
);

export type CreateMiniprogramSubscribeTemplateInput = z.infer<typeof createMiniprogramSubscribeTemplateSchema>;

export type UpdateMiniprogramSubscribeTemplateInput = z.infer<typeof updateMiniprogramSubscribeTemplateSchema>;

// ─── 订阅消息发送 / 授权上报 ────────────────────────────────────────────────────

export const sendMiniprogramSubscribeSchema = z.object({
  accountId: z.number().int().positive(),
  templateId: z.string().min(1, '模板 ID 不能为空').max(128),
  openid: z.string().min(1, 'openid 不能为空').max(64),
  page: z.string().max(256).optional(),
  data: z.record(z.string(), z.unknown()).default({}),
});

export type SendMiniprogramSubscribeInput = z.infer<typeof sendMiniprogramSubscribeSchema>;

export const reportMiniprogramConsentSchema = z.object({
  openid: z.string().min(1, 'openid 不能为空').max(64),
  templateId: z.string().min(1, '模板 ID 不能为空').max(128),
});

export type ReportMiniprogramConsentInput = z.infer<typeof reportMiniprogramConsentSchema>;

// ─── 公开登录 ─────────────────────────────────────────────────────────────────

// ─── 内容安全 ─────────────────────────────────────────────────────────────────

export const textCheckMiniprogramContentSchema = z.object({
  accountId: z.number().int().positive(),
  openid: z.string().min(1, 'openid 不能为空').max(64),
  content: z.string().min(1, '检测内容不能为空').max(5000),
  scene: z.number().int().min(1).max(4).default(1),
});

export type TextCheckMiniprogramContentInput = z.infer<typeof textCheckMiniprogramContentSchema>;

export const mediaCheckMiniprogramContentSchema = z.object({
  accountId: z.number().int().positive(),
  openid: z.string().min(1, 'openid 不能为空').max(64),
  mediaUrl: z
    .string()
    .min(1, '媒体地址不能为空')
    .max(1000)
    .refine(httpUrlOrPath, { message: '媒体地址仅支持 http(s) URL 或站内路径' }),
  mediaType: z.number().int().min(1).max(3).default(1).meta({ description: '1 图片 / 2 音频 / 3 视频' }),
  scene: z.number().int().min(1).max(4).default(1),
});

export type MediaCheckMiniprogramContentInput = z.infer<typeof mediaCheckMiniprogramContentSchema>;

// ─── 客服会话 ─────────────────────────────────────────────────────────────────

export const replyMiniprogramKfSchema = z.object({
  content: z.string().min(1, '回复内容不能为空').max(2000),
});

export type ReplyMiniprogramKfInput = z.infer<typeof replyMiniprogramKfSchema>;

// ─── 版本管理 ─────────────────────────────────────────────────────────────────

export const createMiniprogramVersionSchema = z.object({
  accountId: z.number().int().positive(),
  version: z.string().min(1, '版本号不能为空').max(64),
  description: z.string().max(500).optional(),
});

export type CreateMiniprogramVersionInput = z.infer<typeof createMiniprogramVersionSchema>;

export const grayReleaseMiniprogramVersionSchema = z.object({
  grayPercentage: z.number().int().min(1, '灰度比例至少为 1').max(100, '灰度比例最多为 100'),
  supportDebugerFirst: z.boolean().optional(),
  supportExperiencerFirst: z.boolean().optional(),
});

export type GrayReleaseMiniprogramVersionInput = z.infer<typeof grayReleaseMiniprogramVersionSchema>;

export const rollbackMiniprogramVersionSchema = z.object({
  appVersion: z.string().max(64).optional(),
});

export type RollbackMiniprogramVersionInput = z.infer<typeof rollbackMiniprogramVersionSchema>;

// ─── 体验成员 ─────────────────────────────────────────────────────────────────

export const createMiniprogramTesterSchema = z.object({
  accountId: z.number().int().positive(),
  wechatId: z.string().min(1, '体验者微信号不能为空').max(128),
  remark: z.string().max(256).optional(),
});

export type CreateMiniprogramTesterInput = z.infer<typeof createMiniprogramTesterSchema>;

// ─── 通知中心订阅绑定 ─────────────────────────────────────────────────────────

export const createMiniprogramNotifyBindingSchema = z.object({
  accountId: z.number().int().positive(),
  eventKey: z.string().min(1, '事件标识不能为空').max(128),
  templateId: z.string().min(1, '模板 ID 不能为空').max(128),
  page: z.string().max(256).optional(),
  miniprogramState: z.enum(MINIPROGRAM_SUBSCRIBE_STATES).default('formal'),
  dataMapping: z.record(z.string().max(64), z.string().max(500)).default({}),
  status: entityStatusSchema.default('enabled'),
  remark: z.string().max(500).optional(),
});

export const updateMiniprogramNotifyBindingSchema = partialForUpdate(
  createMiniprogramNotifyBindingSchema.omit({ accountId: true }),
);

export type CreateMiniprogramNotifyBindingInput = z.infer<typeof createMiniprogramNotifyBindingSchema>;

export type UpdateMiniprogramNotifyBindingInput = z.infer<typeof updateMiniprogramNotifyBindingSchema>;

// ─── 官方数据统计 ─────────────────────────────────────────────────────────────

export function normalizeMiniprogramStatsDate(value: string): string {
  return value.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
}

const miniprogramStatsDateSchema = z.string().transform(normalizeMiniprogramStatsDate).pipe(z.iso.date());

export const syncMiniprogramStatsSchema = z
  .object({
    accountId: z.number().int().positive(),
    startDate: miniprogramStatsDateSchema,
    endDate: miniprogramStatsDateSchema,
  })
  .refine((v) => v.startDate <= v.endDate, { message: '开始日期不能晚于结束日期', path: ['endDate'] });

export type SyncMiniprogramStatsInput = z.infer<typeof syncMiniprogramStatsSchema>;

// ─── 隐私指引 ─────────────────────────────────────────────────────────────────

export const miniprogramPrivacyCollectedItemSchema = z.object({
  key: z.string().min(1).max(64),
  label: z.string().min(1).max(64),
  purpose: z.string().min(1).max(200),
});

export const createMiniprogramPrivacyGuideSchema = z.object({
  accountId: z.number().int().positive(),
  title: z.string().min(1, '标题不能为空').max(128),
  content: z.string().min(1, '隐私指引内容不能为空').max(20000),
  collectedItems: z.array(miniprogramPrivacyCollectedItemSchema).max(50).default([]),
  contactInfo: z.string().max(256).optional(),
});

export const updateMiniprogramPrivacyGuideSchema = partialForUpdate(
  createMiniprogramPrivacyGuideSchema.omit({ accountId: true }),
);

export type CreateMiniprogramPrivacyGuideInput = z.infer<typeof createMiniprogramPrivacyGuideSchema>;

export type UpdateMiniprogramPrivacyGuideInput = z.infer<typeof updateMiniprogramPrivacyGuideSchema>;

// ─── 公开登录 ─────────────────────────────────────────────────────────────────

export const miniprogramPublicLoginSchema = z.object({
  code: z.string().min(1, '登录 code 不能为空').max(128),
  phoneCode: z.string().max(128).optional(),
  nickname: z.string().max(64).optional(),
  avatarUrl: z.string().max(512).refine(httpUrlOrPath, { message: '头像地址仅支持 http(s) URL 或站内路径' }).optional(),
  scene: z.string().max(64).optional().meta({ description: '小程序码 scene 参数，携带时累计对应小程序码扫码次数' }),
});

export type MiniprogramPublicLoginInput = z.infer<typeof miniprogramPublicLoginSchema>;
