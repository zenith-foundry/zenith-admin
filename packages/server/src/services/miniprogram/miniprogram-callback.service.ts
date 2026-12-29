import logger from '../../lib/logger';
import { handleMiniprogramContentCheckCallback } from './miniprogram-content.service';
import { recordInboundMiniprogramMessage } from './miniprogram-kf.service';
import { getMiniprogramAccountForPublic } from './miniprogram-account.service';

/**
 * 处理小程序消息推送事件（XML 已验签 / 解密并解析为字段字典）。
 * 支持：内容安全异步检测回调（wxa_media_check）、客服消息与进入客服会话事件。
 */
export async function handleMiniprogramCallbackEvent(accountId: number, fields: Record<string, string>): Promise<void> {
  const account = await getMiniprogramAccountForPublic(accountId);
  if (!account) return;
  let handled = false;
  if (fields.Event === 'wxa_media_check') {
    handled = await handleMiniprogramContentCheckCallback(accountId, fields);
  } else {
    handled = await recordInboundMiniprogramMessage(accountId, account.tenantId, fields);
  }
  logger.info('[miniprogram-callback] 事件处理完成', {
    accountId,
    msgType: fields.MsgType ?? '',
    event: fields.Event ?? '',
    handled,
  });
}
