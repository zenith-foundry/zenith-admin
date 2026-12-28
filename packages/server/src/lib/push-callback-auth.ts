import { timingSafeEqual } from 'node:crypto';
import { HTTPException } from 'hono/http-exception';

export interface PushCallbackAuthOptions {
  expectedToken: string;
  providedToken?: string;
  isProduction: boolean;
}

/** 校验推送回执回调共享密钥：生产环境未配置时 fail-closed，非生产环境允许本地联调 */
export function assertPushCallbackAuthorized(options: PushCallbackAuthOptions): void {
  const expected = options.expectedToken.trim();
  if (!expected) {
    if (options.isProduction) {
      throw new HTTPException(503, { message: '推送回执回调未配置验签密钥' });
    }
    return;
  }
  const provided = options.providedToken ?? '';
  const actual = Buffer.from(provided);
  const wanted = Buffer.from(expected);
  if (actual.length !== wanted.length || !timingSafeEqual(actual, wanted)) {
    throw new HTTPException(401, { message: '推送回调验签失败' });
  }
}
