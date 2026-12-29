import * as z from 'zod';
import { defineContract, op } from '../../core/contract';
import { notificationMatrixGroupSchema } from '../../messaging/contracts/notification-preferences';
import { saveNotificationPreferenceItemSchema } from '../../messaging/validation';

export const miniprogramMemberNotificationContract = defineContract(
  '/api/member/miniprogram/notification-preferences',
  {
    matrix: op.get('/matrix', {
      response: z.array(notificationMatrixGroupSchema),
      summary: '查询会员的小程序订阅消息偏好',
    }),
    save: op.put('/matrix', {
      command: {
        type: 'miniprogram.member-notifications.save',
        execution: 'sync',
        idempotency: 'required',
        maxExecutionMs: 2000,
      },
      body: z.object({
        items: z
          .array(saveNotificationPreferenceItemSchema.extend({ channel: z.literal('miniprogram') }))
          .min(1)
          .max(500),
      }),
      summary: '保存会员的小程序订阅消息偏好',
    }),
  },
  { security: 'member-bearer', feature: 'miniprogram', tags: ['会员小程序订阅消息偏好'] },
);
