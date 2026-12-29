import { createHash } from 'node:crypto';
import redis from '../redis';
import { config } from '../../config';
import { httpGet } from '../http-client';
import type { MpAccountRow } from '../../db/schema';
import { isSandboxAccount } from './sandbox';

const TOKEN_KEY_PREFIX = `${config.redis.keyPrefix}`;
const WECHAT_API_BASE = 'https://api.weixin.qq.com';

/** access_token 提前过期的安全余量（秒），避免临界使用到已失效 token */
const TOKEN_EXPIRY_BUFFER = 300;

/** 微信凭据命名空间：公众号与小程序独立缓存 access_token，账号 id 互不干扰 */
export type WechatCredentialScope = 'mp' | 'miniprogram';

export type WechatCredential = Pick<MpAccountRow, 'id' | 'appId' | 'appSecret'> & {
  scope?: WechatCredentialScope;
};

interface WechatTokenResponse {
  access_token?: string;
  expires_in?: number;
  errcode?: number;
  errmsg?: string;
}

/** 微信接口业务错误（errcode 非 0） */
export class WechatApiError extends Error {
  readonly errcode: number;

  constructor(errcode: number, errmsg: string) {
    super(`微信接口错误[${errcode}] ${errmsg}`);
    this.name = 'WechatApiError';
    this.errcode = errcode;
  }
}

function scopePrefix(scope: WechatCredentialScope | undefined): string {
  return scope === 'miniprogram' ? 'miniprogram' : 'mp';
}

function tokenKey(accountId: number, scope?: WechatCredentialScope): string {
  return `${TOKEN_KEY_PREFIX}${scopePrefix(scope)}:access_token:${accountId}`;
}

function credentialTokenKey(account: WechatCredential): string {
  const key = tokenKey(account.id, account.scope);
  if (account.scope !== 'miniprogram') return key;
  const revision = createHash('sha256')
    .update(JSON.stringify([account.appId, account.appSecret]))
    .digest('hex');
  return `${key}:${revision}`;
}

/** 强制向微信服务器拉取新的 access_token 并写入 Redis 缓存。 */
export async function refreshMpAccessToken(account: WechatCredential): Promise<string> {
  if (isSandboxAccount(account)) return 'sandbox-access-token';
  const url =
    `${WECHAT_API_BASE}/cgi-bin/token?grant_type=client_credential` +
    `&appid=${encodeURIComponent(account.appId)}` +
    `&secret=${encodeURIComponent(account.appSecret)}`;
  // httpLog 关闭：URL 含 appSecret，避免写入出站日志
  const resp = await httpGet(url, { timeout: 10_000, httpLog: { level: 'off' } });
  const data = await resp.json<WechatTokenResponse>();
  if (!data.access_token) {
    throw new WechatApiError(data.errcode ?? -1, data.errmsg ?? '获取 access_token 失败');
  }
  const ttl = Math.max((data.expires_in ?? 7200) - TOKEN_EXPIRY_BUFFER, 60);
  await redis.set(credentialTokenKey(account), data.access_token, 'EX', ttl);
  return data.access_token;
}

/** 获取 access_token：优先读 Redis 缓存，未命中则向微信拉取。 */
export async function getMpAccessToken(account: WechatCredential): Promise<string> {
  if (isSandboxAccount(account)) return 'sandbox-access-token';
  const cached = await redis.get(credentialTokenKey(account));
  if (cached) return cached;
  return refreshMpAccessToken(account);
}

/** 清除指定账号缓存的 access_token（删除账号或更新凭证后调用；公众号默认命名空间）。 */
export async function clearMpAccessToken(accountId: number, scope: WechatCredentialScope = 'mp'): Promise<void> {
  await redis.del(tokenKey(accountId, scope));
}
