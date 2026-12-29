import * as z from 'zod';

export const billingPublicSettingsSchema = z.object({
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
});
