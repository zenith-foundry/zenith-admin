import * as z from 'zod';
import { defineContract, op } from '../../core/contract';
import { miniprogramAccountIdParam } from './_common';

const query = z.object({
  signature: z.string().optional(),
  msg_signature: z.string().optional(),
  timestamp: z.string().optional(),
  nonce: z.string().optional(),
  echostr: z.string().optional(),
  encrypt_type: z.string().optional(),
});
const statusResponses = [
  { status: 403, description: '签名或消息格式校验失败' },
  { status: 404, description: '小程序账号不存在' },
  { status: 413, description: '消息体超过大小限制' },
  { status: 500, description: '处理失败，请稍后重试' },
] as const;

export const miniprogramCallbackContract = defineContract(
  '/api/public/miniprogram/callback',
  {
    verify: op.get('/{accountId}', {
      params: miniprogramAccountIdParam,
      query,
      public: true,
      kind: 'text',
      response: z.string(),
      statusResponses,
      summary: '校验微信小程序消息推送配置',
    }),
    receive: op.post('/{accountId}', {
      params: miniprogramAccountIdParam,
      query,
      public: true,
      kind: 'text',
      response: z.string(),
      command: {
        type: 'miniprogram.callback.receive',
        execution: 'sync',
        idempotency: 'protocol',
        idempotencyReason: 'callback-protocol',
      },
      statusResponses,
      summary: '接收微信小程序消息推送',
    }),
  },
  { tags: ['小程序回调'] },
);
