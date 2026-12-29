import { and, eq, sql } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { db } from '../../db';
import { miniprogramSubscribeConsents, miniprogramSubscribeSends } from '../../db/schema';
import type { MiniprogramSubscribeSendRow, NewMiniprogramSubscribeSend } from '../../db/schema';
import { requireFirstRow, requireRow } from '../db-assert';
import { exactTenantCondition } from '../tenant';
import { WechatApiError, type WechatCredential } from './access-token';
import { sendSubscribeMessage } from './miniprogram';
import { requireSafeMiniprogramText } from './miniprogram-content-check';
/** 先落投递意图。微信无稳定发送幂等键，结果不明时保留待确认记录。 */
export async function deliverMiniprogramSubscription(
  credential: WechatCredential & { contentCheckEnabled: boolean },
  values: Omit<NewMiniprogramSubscribeSend, 'id' | 'status'> & { dispatchKey: string; tenantId: number | null },
  state?: Parameters<typeof sendSubscribeMessage>[1]['miniprogramState'],
): Promise<MiniprogramSubscribeSendRow> {
  const [attempt] = await db
    .insert(miniprogramSubscribeSends)
    .values({ ...values, status: 'pending' })
    .onConflictDoNothing({ target: miniprogramSubscribeSends.dispatchKey })
    .returning();
  const where = and(
    eq(miniprogramSubscribeSends.dispatchKey, values.dispatchKey),
    exactTenantCondition(miniprogramSubscribeSends.tenantId, values.tenantId),
  );
  if (!attempt) {
    const existing = await requireFirstRow(
      db.select().from(miniprogramSubscribeSends).where(where).limit(1),
      '发送记录不存在',
    );
    if (existing.status === 'success') return existing;
    throw new HTTPException(409, {
      message: existing.status === 'pending' ? '已有发送记录待确认' : '已有失败发送记录',
    });
  }

  try {
    const content = Object.values(values.data ?? {})
      .flatMap((entry) => {
        if (typeof entry === 'string') return [entry];
        if (entry && typeof entry === 'object' && 'value' in entry && typeof entry.value === 'string')
          return [entry.value];
        return [];
      })
      .join('\n');
    await requireSafeMiniprogramText({ ...credential, tenantId: values.tenantId }, values.openid, content, 2);
  } catch (err) {
    await db
      .update(miniprogramSubscribeSends)
      .set({
        status: 'failed',
        errMsg: (err instanceof HTTPException ? err.message : '内容安全检查未完成').slice(0, 500),
      })
      .where(where);
    throw err;
  }

  try {
    const { page: messagePage } = values;
    await sendSubscribeMessage(credential, {
      openid: values.openid,
      templateId: values.templateId,
      page: messagePage ?? undefined,
      data: values.data ?? {},
      miniprogramState: state,
    });
  } catch (err) {
    if (err instanceof WechatApiError) {
      await db
        .update(miniprogramSubscribeSends)
        .set({
          status: 'failed',
          errcode: err.errcode,
          errMsg: err.message.slice(0, 500),
        })
        .where(where);
      throw err;
    }
    throw new HTTPException(502, { message: '微信发送结果待确认，请核查发送记录' });
  }

  try {
    return await db.transaction(async (tx) => {
      const [sent] = await tx.update(miniprogramSubscribeSends).set({ status: 'success' }).where(where).returning();
      await tx
        .update(miniprogramSubscribeConsents)
        .set({
          remainingCount: sql`greatest(${miniprogramSubscribeConsents.remainingCount} - 1, 0)`,
          lastUsedAt: new Date(),
        })
        .where(
          and(
            eq(miniprogramSubscribeConsents.accountId, values.accountId),
            eq(miniprogramSubscribeConsents.openid, values.openid),
            eq(miniprogramSubscribeConsents.templateId, values.templateId),
            exactTenantCondition(miniprogramSubscribeConsents.tenantId, values.tenantId),
          ),
        );
      return requireRow(sent, '发送记录不存在');
    });
  } catch (cause) {
    throw new HTTPException(500, { message: '微信已接收消息，本地发送记录待确认', cause });
  }
}
