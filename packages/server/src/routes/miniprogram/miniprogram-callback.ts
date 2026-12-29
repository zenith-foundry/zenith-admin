/**
 * 小程序消息推送回调（公开端点，无需登录，由微信服务器调用）。
 *
 *   GET  — 服务器配置校验（返回 echostr）
 *   POST — 接收消息 / 事件（明文或安全模式 AES 加密），返回 success
 */
import { OpenAPIHono, createRoute, defineOpenAPIRoute, z } from '@hono/zod-openapi';
import { validationHook } from '../../lib/openapi-schemas';
import redis from '../../lib/redis';
import { config } from '../../config';
import { redisTenantScope } from '../../lib/redis-key-scope';
import {
  verifyWechatSignature,
  msgSignature,
  timingSafeCompare,
  decryptWechatMessage,
  parseWechatXml,
} from '../../lib/wechat';
import logger from '../../lib/logger';
import { lazyService } from '../../lib/lazy-service';

const { getMiniprogramAccountForPublic } = lazyService(
  () => import('../../services/miniprogram/miniprogram-account.service'),
);
const { handleMiniprogramCallbackEvent } = lazyService(
  () => import('../../services/miniprogram/miniprogram-callback.service'),
);

const router = new OpenAPIHono({ defaultHook: validationHook });

const MAX_CALLBACK_BODY = 64 * 1024;
const CALLBACK_REPLAY_TTL_SECONDS = 900;

const CallbackParam = z.object({
  accountId: z.coerce
    .number()
    .int()
    .openapi({ param: { name: 'accountId', in: 'path' }, example: 1 }),
});

const CallbackQuery = z.object({
  signature: z.string().optional(),
  msg_signature: z.string().optional(),
  timestamp: z.string().optional(),
  nonce: z.string().optional(),
  echostr: z.string().optional(),
  encrypt_type: z.string().optional(),
});

const textResponses = {
  200: { description: '处理结果（纯文本）', content: { 'text/plain': { schema: z.string() } } },
  403: { description: '签名校验失败', content: { 'text/plain': { schema: z.string() } } },
  404: { description: '小程序账号不存在', content: { 'text/plain': { schema: z.string() } } },
  500: { description: '服务端处理失败（触发微信重试）', content: { 'text/plain': { schema: z.string() } } },
} as const;

function replayKey(
  account: { id: number; tenantId: number | null },
  timestamp: string | undefined,
  nonce: string | undefined,
): string | null {
  return timestamp && nonce
    ? `${config.redis.keyPrefix}miniprogram:callback:replay:${redisTenantScope(account.tenantId)}:${account.id}:${timestamp}:${nonce}`
    : null;
}

const verifyRoute = defineOpenAPIRoute({
  route: createRoute({
    method: 'get',
    path: '/{accountId}',
    tags: ['小程序回调（公开）'],
    summary: '微信服务器配置校验（公开，无需登录）',
    security: [],
    description: '微信公众平台保存「消息推送」配置时回调此端点，校验 signature 通过后原样返回 echostr。',
    request: { params: CallbackParam, query: CallbackQuery },
    responses: textResponses,
  }),
  handler: async (c) => {
    const { accountId } = c.req.valid('param');
    const { signature, timestamp, nonce, echostr } = c.req.valid('query');
    const account = await getMiniprogramAccountForPublic(accountId);
    if (!account) return c.text('', 404);
    if (!verifyWechatSignature(account.token, signature, timestamp, nonce)) return c.text('', 403);
    return c.text(echostr ?? '', 200);
  },
});

const receiveRoute = defineOpenAPIRoute({
  route: createRoute({
    method: 'post',
    path: '/{accountId}',
    tags: ['小程序回调（公开）'],
    summary: '接收微信推送消息 / 事件（公开，无需登录）',
    security: [],
    description: '验签后解析消息（安全模式自动 AES 解密）并分发事件；返回 success 表示已受理。',
    request: { params: CallbackParam, query: CallbackQuery },
    responses: textResponses,
  }),
  handler: async (c) => {
    const { accountId } = c.req.valid('param');
    const { signature, msg_signature: msgSig, timestamp, nonce, encrypt_type: encryptType } = c.req.valid('query');
    const account = await getMiniprogramAccountForPublic(accountId);
    if (!account) return c.text('', 404);
    if (account.status === 'disabled') return c.text('success', 200);

    const contentLength = Number(c.req.header('content-length') ?? '');
    if (Number.isFinite(contentLength) && contentLength > MAX_CALLBACK_BODY) return c.text('', 403);
    const rawBody = await c.req.raw.clone().text();
    if (Buffer.byteLength(rawBody, 'utf8') > MAX_CALLBACK_BODY) return c.text('', 403);

    const encrypted = encryptType === 'aes' || /<Encrypt>/.test(rawBody);
    let plainXml: string;
    if (encrypted) {
      const encrypt = parseWechatXml(rawBody).Encrypt;
      if (!encrypt) return c.text('', 403);
      if (!timingSafeCompare(msgSignature(account.token, timestamp ?? '', nonce ?? '', encrypt), msgSig)) {
        return c.text('', 403);
      }
      if (!account.encodingAesKey) return c.text('', 403);
      try {
        plainXml = decryptWechatMessage(account.encodingAesKey, account.appId, encrypt);
      } catch (err) {
        logger.warn(`[miniprogram-callback] 解密失败: ${(err as Error).message}`);
        return c.text('', 403);
      }
    } else {
      if (!verifyWechatSignature(account.token, signature, timestamp, nonce)) return c.text('', 403);
      plainXml = rawBody;
    }

    let fields: Record<string, string>;
    try {
      fields = parseWechatXml(plainXml);
    } catch (err) {
      logger.warn(`[miniprogram-callback] 报文解析失败: ${(err as Error).message}`);
      return c.text('success', 200);
    }

    const key = replayKey(account, timestamp, nonce);
    if (key) {
      try {
        const cached = await redis.get(key);
        if (cached !== null) return c.text('success', 200);
      } catch (err) {
        logger.warn(`[miniprogram-callback] 重放检查失败（放行）: ${(err as Error).message}`);
      }
    }

    try {
      await handleMiniprogramCallbackEvent(accountId, fields);
    } catch (err) {
      logger.error(`[miniprogram-callback] 事件处理失败，返回 500 触发微信重试: ${(err as Error).message}`);
      return c.text('', 500);
    }

    if (key) {
      try {
        await redis.set(key, 'success', 'EX', CALLBACK_REPLAY_TTL_SECONDS);
      } catch (err) {
        logger.warn(`[miniprogram-callback] 重放结果缓存失败: ${(err as Error).message}`);
      }
    }
    return c.text('success', 200);
  },
});

router.openapiRoutes([verifyRoute, receiveRoute] as const);

export default router;
