import * as z from 'zod';
import { defineContract, op } from '../../core/contract';
const memberPreferenceChange = z.object({ eventKey: z.string().min(1).max(100), enabled: z.boolean() });
const memberPreference = memberPreferenceChange
  .extend({ label: z.string(), locked: z.boolean() })
  .meta({ id: 'MiniprogramMemberNotificationPreference' });

export const miniprogramMemberNotificationContract = defineContract(
  '/api/member/miniprogram/notification-preferences',
  {
    matrix: op.get('/matrix', {
      response: z.array(memberPreference),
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
        items: z.array(memberPreferenceChange).min(1).max(500),
      }),
      summary: '保存会员的小程序订阅消息偏好',
    }),
  },
  { security: 'member-bearer', feature: 'miniprogram', tags: ['会员小程序订阅消息偏好'] },
);
