import * as z from 'zod';
import { defineSettingsModule } from '../module-def';

/** SaaS 租户计费平台级设置 */
export const billingSettingsSchema = z
  .object({
    selfServiceSignupEnabled: z.boolean().default(false).meta({
      title: '允许自助注册开通',
      description: '开启后允许访客在注册页创建租户并自动开通试用订阅，需要同时开启「允许注册」与多租户模式',
    }),
    defaultTrialPlanCode: z.string().max(50).default('professional').meta({
      title: '默认试用套餐编码',
      description: '未指定套餐时可回退的试用套餐编码',
    }),
    graceDays: z.int().min(0).max(365).default(7).meta({
      title: '宽限天数',
      description: '订阅到期或试用结束后仍未支付时的宽限天数，宽限期内功能保持可用',
    }),
    invoiceDueDays: z.int().min(0).max(365).default(7).meta({
      title: '账单支付期限（天）',
      description: '账单生成后的默认支付期限',
    }),
    dunningReminderDays: z.array(z.int().min(0).max(365)).max(30).default([1, 3, 7]).meta({
      title: '逾期提醒天数',
      description: '逾期后第 N 天发送催缴提醒',
    }),
    autoSuspend: z.boolean().default(true).meta({
      title: '宽限期后自动停服',
      description: '开启后宽限期结束仍未支付将自动停用付费功能，仅保留计费与认证入口',
    }),
    suspendRetentionDays: z.int().min(1).max(3650).default(30).meta({
      title: '停服后保留天数',
      description: '停服后保留租户数据的天数，超出后由平台人工处理归档',
    }),
    taxIncluded: z.boolean().default(true).meta({
      title: '价格含税',
      description: '开启时套餐价格视为含税价，账单税额从总额中拆分展示',
    }),
    taxRatePercent: z.number().min(0).max(100).default(6).meta({
      title: '税率（%）',
      description: '账单税额展示使用的默认税率',
    }),
    invoicePrefix: z.string().min(1).max(16).default('INV').meta({
      title: '账单号前缀',
      description: '生成账单号使用的前缀',
    }),
    platformPaymentApplicationId: z.int().positive().nullable().default(null).meta({
      title: '平台收款支付应用',
      description: '平台收款使用的支付应用 ID（tenant_id 为空的平台级应用）；未配置时自动选择唯一的平台启用支付应用',
    }),
    supportEmail: z.string().max(128).default('').meta({
      title: '计费支持邮箱',
      description: '展示在账单与停服提示中的联系邮箱',
    }),
  })
  .meta({ id: 'Settings.Billing' });

export type BillingSettings = z.output<typeof billingSettingsSchema>;

export const billingSettingsModule = defineSettingsModule({
  schema: billingSettingsSchema,
  title: '租户计费',
  description: 'SaaS 租户试用、宽限期、催缴与平台收款设置',
  scope: 'platform',
  platformOnly: 'multi-tenant',
  readPermission: 'system:setting:view',
  writePermission: 'system:setting:update',
  visibility: {
    selfServiceSignupEnabled: 'public',
    defaultTrialPlanCode: 'public',
    graceDays: 'public',
  },
  sort: 95,
});
