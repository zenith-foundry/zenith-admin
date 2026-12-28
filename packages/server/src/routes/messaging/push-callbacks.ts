/**
 * App 推送送达回执回调（公开，供应商服务端调用，无需登录）。
 *
 * 极光在控制台配置回调地址后，以 HTTP POST 推送送达 / 点击回执。
 * 报文宽松解析：data 支持单事件或事件数组；type 兼容字符串与数字编码。
 * 未匹配到发送记录的事件静默忽略——对已验签回调返回 200，避免重试轰炸。
 * 配置 JPUSH_CALLBACK_TOKEN 后校验请求体 token 或 X-JPush-Token 头；生产环境未配置时 fail-closed。
 */
import { OpenAPIHono } from '@hono/zod-openapi';
import { pushCallbackContract } from '@zenith/shared/messaging';
import { config } from '../../config';
import { defineContractRoute } from '../../lib/contract-route';
import { okBody, validationHook } from '../../lib/openapi-schemas';
import logger from '../../lib/logger';
import { lazyService } from '../../lib/lazy-service';
import { assertPushCallbackAuthorized } from '../../lib/push-callback-auth';
const { applyPushReceipt } = lazyService(() => import('../../services/messaging/push-send-logs.service'));

const router = new OpenAPIHono({ defaultHook: validationHook });

function normalizeReceiptType(type: string | number | undefined): 'received' | 'click' | null {
  if (type === undefined || type === 'received' || type === 0) return 'received';
  if (type === 'click' || type === 'opened' || type === 1) return 'click';
  return null;
}

const jpushCallbackRoute = defineContractRoute(pushCallbackContract.jpush, {
  middleware: [],
  handler: async (c) => {
    const body = c.req.valid('json');
    assertPushCallbackAuthorized({
      expectedToken: config.jpushCallbackToken,
      providedToken: body.token ?? c.req.header('x-jpush-token'),
      isProduction: config.isProduction,
    });
    const events = Array.isArray(body.data) ? body.data : [body.data];
    let processed = 0;
    let accepted = 0;
    for (const event of events) {
      const type = normalizeReceiptType(event.type);
      if (!type) continue;
      accepted += 1;
      const updated = await applyPushReceipt({
        provider: 'jpush',
        msgId: String(event.msg_id),
        type,
        itime: event.itime,
      });
      if (updated) processed += 1;
    }
    if (processed < events.length) {
      logger.info(`[push-callbacks] 极光回执 ${events.length} 条,写回 ${processed} 条（其余无匹配记录或已幂等跳过）`);
    }
    return c.json(okBody({ received: events.length, processed: accepted }), 200);
  },
});

router.openapiRoutes([jpushCallbackRoute] as const);

export default router;
