import { HTTPException } from 'hono/http-exception';
import { db } from '../../db';
import { miniprogramContentChecks } from '../../db/schema';
import { WechatApiError, type WechatCredential } from './access-token';
import { miniProgramMsgSecCheck } from './miniprogram';

export async function checkMiniprogramText(
  account: WechatCredential & { tenantId: number | null },
  openid: string,
  content: string,
  scene: number,
) {
  const values = {
    accountId: account.id,
    tenantId: account.tenantId,
    openid,
    content,
    scene,
    targetType: 'text' as const,
  };
  let checked: Awaited<ReturnType<typeof miniProgramMsgSecCheck>>;
  try {
    checked = await miniProgramMsgSecCheck(account, { content, openid, scene });
  } catch (cause) {
    const message = cause instanceof WechatApiError ? cause.message : '微信内容安全检测暂不可用';
    await db.insert(miniprogramContentChecks).values({ ...values, result: 'failed', errMsg: message.slice(0, 500) });
    throw new HTTPException(cause instanceof WechatApiError ? 400 : 502, { message, cause });
  }
  const [row] = await db
    .insert(miniprogramContentChecks)
    .values({
      ...values,
      result: checked.suggest,
      // 命中标签仅在需要人审 / 违规时有语义；通过时微信返回的 100 不代表命中，统一存空
      label: checked.suggest === 'pass' ? null : checked.label,
    })
    .returning();
  return row;
}

export async function requireSafeMiniprogramText(
  account: WechatCredential & { tenantId: number | null; contentCheckEnabled?: boolean },
  openid: string,
  content: string,
  scene: number,
) {
  if (!account.contentCheckEnabled || !content.trim()) return;
  const checked = await checkMiniprogramText(account, openid, content, scene);
  if (checked.result !== 'pass') {
    throw new HTTPException(422, { message: '内容未通过小程序安全检测，已停止发送' });
  }
}
