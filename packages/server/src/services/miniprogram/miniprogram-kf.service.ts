import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { db } from '../../db';
import { miniprogramKfSessions, miniprogramMessages } from '../../db/schema';
import type { MiniprogramKfSessionRow, MiniprogramMessageRow } from '../../db/schema';
import { requireFirstRow, requireRow } from '../../lib/db-assert';
import { listRows } from '../../lib/list-query';
import { buildWhere, keywordCondition } from '../../lib/where-helpers';
import { tenantScope } from '../../lib/tenant';
import { pickEntity } from '../../lib/entity-map';
import { sendCustomMessage, WechatApiError } from '../../lib/wechat';
import type { QueryOutputOf } from '@zenith/shared/core';
import {
  miniprogramKfSessionSchema,
  miniprogramMessageSchema,
  type ReplyMiniprogramKfInput,
  type miniprogramKfSessionContract,
} from '@zenith/shared/miniprogram';
import { ensureMiniprogramAccountExists } from './miniprogram-account.service';

export function mapMiniprogramKfSession(row: MiniprogramKfSessionRow) {
  return pickEntity(miniprogramKfSessionSchema, row);
}

export function mapMiniprogramMessage(row: MiniprogramMessageRow) {
  return pickEntity(miniprogramMessageSchema, row);
}

export async function ensureMiniprogramKfSessionExists(id: number): Promise<MiniprogramKfSessionRow> {
  return requireFirstRow(
    db
      .select()
      .from(miniprogramKfSessions)
      .where(and(eq(miniprogramKfSessions.id, id), tenantScope(miniprogramKfSessions)))
      .limit(1),
    '客服会话不存在',
  );
}

export async function listMiniprogramKfSessions(q: QueryOutputOf<typeof miniprogramKfSessionContract.list>) {
  await ensureMiniprogramAccountExists(q.accountId);
  const where = buildWhere(
    eq(miniprogramKfSessions.accountId, q.accountId),
    tenantScope(miniprogramKfSessions),
    keywordCondition(q.keyword, [miniprogramKfSessions.openid], 'ilike'),
    q.status ? eq(miniprogramKfSessions.status, q.status) : undefined,
  );
  return listRows({
    page: q.page,
    pageSize: q.pageSize,
    table: miniprogramKfSessions,
    where,
    orderBy: [desc(miniprogramKfSessions.updatedAt), desc(miniprogramKfSessions.id)],
    map: mapMiniprogramKfSession,
  });
}

export async function getMiniprogramKfSession(id: number) {
  return mapMiniprogramKfSession(await ensureMiniprogramKfSessionExists(id));
}

export async function listMiniprogramKfMessages(
  sessionId: number,
  q: QueryOutputOf<typeof miniprogramKfSessionContract.messages>,
) {
  await ensureMiniprogramKfSessionExists(sessionId);
  const where = buildWhere(eq(miniprogramMessages.sessionId, sessionId), tenantScope(miniprogramMessages));
  return listRows({
    page: q.page,
    pageSize: q.pageSize,
    table: miniprogramMessages,
    where,
    orderBy: [asc(miniprogramMessages.id)],
    map: mapMiniprogramMessage,
  });
}

export async function replyMiniprogramKfSession(sessionId: number, input: ReplyMiniprogramKfInput) {
  const session = await ensureMiniprogramKfSessionExists(sessionId);
  if (session.status === 'closed') throw new HTTPException(400, { message: '会话已关闭，无法回复' });
  const account = await ensureMiniprogramAccountExists(session.accountId);
  try {
    await sendCustomMessage(
      { id: account.id, appId: account.appId, appSecret: account.appSecret, scope: 'miniprogram' },
      { openid: session.openid, content: input.content },
    );
    const [message] = await db
      .insert(miniprogramMessages)
      .values({
        accountId: session.accountId,
        sessionId: session.id,
        openid: session.openid,
        direction: 'out',
        msgType: 'text',
        content: input.content,
        status: 'sent',
        tenantId: session.tenantId,
      })
      .returning();
    await db
      .update(miniprogramKfSessions)
      .set({ lastMessageAt: new Date(), unreadCount: 0 })
      .where(and(eq(miniprogramKfSessions.id, session.id), tenantScope(miniprogramKfSessions)));
    return mapMiniprogramMessage(message);
  } catch (err) {
    const message = err instanceof WechatApiError ? err.message : '调用微信接口失败，请检查网络或稍后重试';
    await db.insert(miniprogramMessages).values({
      accountId: session.accountId,
      sessionId: session.id,
      openid: session.openid,
      direction: 'out',
      msgType: 'text',
      content: input.content,
      status: 'failed',
      errMsg: message.slice(0, 500),
      tenantId: session.tenantId,
    });
    if (err instanceof WechatApiError) throw new HTTPException(400, { message: err.message });
    throw new HTTPException(502, { message: '调用微信接口失败，请检查网络或稍后重试' });
  }
}

export async function closeMiniprogramKfSession(sessionId: number) {
  await ensureMiniprogramKfSessionExists(sessionId);
  const [updated] = await db
    .update(miniprogramKfSessions)
    .set({ status: 'closed' })
    .where(and(eq(miniprogramKfSessions.id, sessionId), tenantScope(miniprogramKfSessions)))
    .returning();
  return mapMiniprogramKfSession(requireRow(updated, '客服会话不存在'));
}

async function upsertInboundSession(
  accountId: number,
  tenantId: number | null,
  openid: string,
  now: Date,
  incrementUnread: boolean,
): Promise<MiniprogramKfSessionRow> {
  const [existing] = await db
    .select()
    .from(miniprogramKfSessions)
    .where(and(eq(miniprogramKfSessions.accountId, accountId), eq(miniprogramKfSessions.openid, openid)))
    .limit(1);
  if (!existing) {
    const [created] = await db
      .insert(miniprogramKfSessions)
      .values({
        accountId,
        openid,
        status: 'open',
        unreadCount: incrementUnread ? 1 : 0,
        lastMessageAt: now,
        tenantId,
      })
      .returning();
    return created;
  }
  const [updated] = await db
    .update(miniprogramKfSessions)
    .set({
      status: 'open',
      lastMessageAt: now,
      ...(incrementUnread ? { unreadCount: sql`${miniprogramKfSessions.unreadCount} + 1` } : {}),
    })
    .where(eq(miniprogramKfSessions.id, existing.id))
    .returning();
  return updated;
}

/**
 * 公开回调：把用户消息 / 进入客服会话事件写入本地客服会话。
 * 返回是否记录（非客服相关事件返回 false）。
 */
export async function recordInboundMiniprogramMessage(
  accountId: number,
  tenantId: number | null,
  fields: Record<string, string>,
): Promise<boolean> {
  const openid = fields.FromUserName;
  if (!openid) return false;
  const rawType = fields.MsgType ?? '';
  const now = new Date();
  if (rawType === 'event') {
    if (fields.Event !== 'user_enter_tempsession') return false;
    const session = await upsertInboundSession(accountId, tenantId, openid, now, false);
    await db.insert(miniprogramMessages).values({
      accountId,
      sessionId: session.id,
      openid,
      direction: 'in',
      msgType: 'event',
      content: 'user_enter_tempsession',
      status: 'received',
      tenantId,
    });
    return true;
  }
  if (rawType !== 'text' && rawType !== 'image') return false;
  const content = rawType === 'text' ? (fields.Content ?? null) : (fields.PicUrl ?? null);
  const session = await upsertInboundSession(accountId, tenantId, openid, now, true);
  await db.insert(miniprogramMessages).values({
    accountId,
    sessionId: session.id,
    openid,
    direction: 'in',
    msgType: rawType,
    content,
    status: 'received',
    tenantId,
  });
  return true;
}
