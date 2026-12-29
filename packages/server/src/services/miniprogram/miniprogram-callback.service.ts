import type { QueryOutputOf } from '@zenith/shared/core';
import type { miniprogramCallbackContract } from '@zenith/shared/miniprogram';
import { withDbScope } from '../../db/scope';
import logger from '../../lib/logger';
import {
  decryptWechatMessage,
  msgSignature,
  parseWechatXml,
  timingSafeCompare,
  verifyWechatSignature,
} from '../../lib/wechat';
import { handleMiniprogramContentCheckCallback } from './miniprogram-content.service';
import { recordInboundMiniprogramMessage } from './miniprogram-kf.service';
import { getMiniprogramAccountForPublic } from './miniprogram-account.service';

type Query = QueryOutputOf<typeof miniprogramCallbackContract.receive>;
type Reply = { body: string; status: 200 | 403 | 404 | 500 };
const success: Reply = { body: 'success', status: 200 };
const denied: Reply = { body: '', status: 403 };
const missing: Reply = { body: '', status: 404 };

export async function verifyMiniprogramCallback(accountId: number, query: Query): Promise<Reply> {
  const account = await getMiniprogramAccountForPublic(accountId);
  if (!account) return missing;
  const { signature, timestamp, nonce, echostr } = query;
  return verifyWechatSignature(account.token, signature, timestamp, nonce)
    ? { body: echostr ?? '', status: 200 }
    : denied;
}

function callbackFields(raw: string): Record<string, string> {
  const first = raw.trimStart()[0];
  if (first === '<') return parseWechatXml(raw);
  if (first !== '{') return {};
  const value: Record<string, unknown> = JSON.parse(raw);
  const entries = Object.entries(value).filter(
    (entry): entry is [string, string | number] => typeof entry[1] === 'string' || typeof entry[1] === 'number',
  );
  const fields = Object.fromEntries(entries.map(([key, item]) => [key, String(item)]));
  if (value.result && typeof value.result === 'object') {
    const result = value.result as Record<string, unknown>;
    if (typeof result.suggest === 'string') fields.result = result.suggest;
    if (typeof result.label === 'number') fields.label = String(result.label);
  }
  return fields;
}

export async function receiveMiniprogramCallback(accountId: number, query: Query, raw: string): Promise<Reply> {
  const account = await getMiniprogramAccountForPublic(accountId);
  if (!account) return missing;
  const { signature, msg_signature: msgSig, timestamp, nonce, encrypt_type: encryptType } = query;
  const seconds = Number(timestamp);
  if (!nonce || !Number.isSafeInteger(seconds) || Math.abs(Date.now() / 1000 - seconds) > 900) return denied;
  let fields: Record<string, string>;
  try {
    fields = callbackFields(raw);
    if (encryptType === 'aes' || fields.Encrypt) {
      if (
        !timestamp ||
        !fields.Encrypt ||
        !account.encodingAesKey ||
        !timingSafeCompare(msgSignature(account.token, timestamp, nonce, fields.Encrypt), msgSig)
      )
        return denied;
      fields = callbackFields(decryptWechatMessage(account.encodingAesKey, account.appId, fields.Encrypt));
    } else {
      if (account.encryptMode === 'safe' || !verifyWechatSignature(account.token, signature, timestamp, nonce))
        return denied;
    }
  } catch {
    return denied;
  }
  if (account.status === 'disabled' && fields.Event !== 'wxa_media_check') return success;
  if (!fields.MsgType && !fields.Event) return denied;
  try {
    await withDbScope(
      account.tenantId === null ? { mode: 'tenantless' } : { mode: 'tenant', tenantId: account.tenantId },
      async () => {
        if (fields.Event === 'wxa_media_check') {
          await handleMiniprogramContentCheckCallback(accountId, account.tenantId, fields);
          return;
        }
        await recordInboundMiniprogramMessage(accountId, account.tenantId, fields, `${timestamp}:${nonce}`);
      },
    );
    return success;
  } catch (err) {
    logger.error({ err, accountId }, '小程序回调处理失败');
    return { body: '', status: 500 };
  }
}
