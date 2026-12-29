import logger from '../../lib/logger';

/**
 * 处理小程序消息推送事件（XML 已验签 / 解密并解析为字段字典）。
 * Phase 1 仅记录入站事件；内容安全异步回调与客服消息在后续阶段接入。
 */
export async function handleMiniprogramCallbackEvent(accountId: number, fields: Record<string, string>): Promise<void> {
  logger.info('[miniprogram-callback] 收到消息事件', {
    accountId,
    msgType: fields.MsgType ?? '',
    event: fields.Event ?? '',
    openid: fields.FromUserName ? fields.FromUserName.slice(0, 8) : '',
  });
}
