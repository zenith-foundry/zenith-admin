import { listOrderBy } from '../../lib/list-order';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { db } from '../../db';
import { miniprogramKfSessions, miniprogramMessages } from '../../db/schema';
import type { MiniprogramKfSessionRow, MiniprogramMessageRow } from '../../db/schema';
import { requireFirstRow, requireRow } from '../../lib/db-assert';
import { listRows } from '../../lib/list-query';
import { buildWhere, keywordCondition } from '../../lib/where-helpers';
import { exactTenantCondition, tenantScope } from '../../lib/tenant';
import { pickEntity } from '../../lib/entity-map';
import { sendCustomMessage, WechatApiError } from '../../lib/wechat';
import type { QueryOutputOf } from '@zenith/shared/core';
import {
  miniprogramKfSessionSchema,
  miniprogramMessageSchema,
  type ReplyMiniprogramKfInput,
  type miniprogramKfSessionContract,
} from '@zenith/shared/miniprogram';
import { ensureMiniprogramAccountExists, requireEnabledMiniprogramAccount } from './miniprogram-account.service';
import { requireSafeMiniprogramText } from '../../lib/wechat/miniprogram-content-check';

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
    orderBy: listOrderBy(q.sortBy ? miniprogramKfSessions[q.sortBy] : undefined, q.sortOrder, [
      desc(miniprogramKfSessions.updatedAt),
      desc(miniprogramKfSessions.id),
    ]),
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
  const account = await requireEnabledMiniprogramAccount(session.accountId);
  await requireSafeMiniprogramText(account, session.openid, input.content, 2);
  try {
    await sendCustomMessage(
      { id: account.id, appId: account.appId, appSecret: account.appSecret, scope: 'miniprogram' },
      { openid: session.openid, content: input.content },
    );
  } catch (err) {
    if (!(err instanceof WechatApiError))
      throw new HTTPException(502, { message: '微信客服消息投递结果待确认', cause: err });
    const message = err.message;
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
    throw new HTTPException(400, { message });
  }
  try {
    return await db.transaction(async (tx) => {
      const [message] = await tx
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
      await tx
        .update(miniprogramKfSessions)
        .set({ lastMessageAt: new Date(), unreadCount: 0 })
        .where(and(eq(miniprogramKfSessions.id, session.id), tenantScope(miniprogramKfSessions)));
      return mapMiniprogramMessage(message);
    });
  } catch (cause) {
    throw new HTTPException(500, { message: '微信已接收客服消息，本地记录待确认', cause });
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

/** 微信可能重复投递同一消息，会话和未读计数与去重记录一起提交。 */
export async function recordInboundMiniprogramMessage(
  accountId: number,
  tenantId: number | null,
  fields: Record<string, string>,
  deliveryKey: string,
): Promise<boolean> {
  const openid = fields.FromUserName;
  const type = fields.MsgType;
  if (!openid || openid.length > 64) return false;
  if (type !== 'text' && type !== 'image' && (type !== 'event' || fields.Event !== 'user_enter_tempsession'))
    return false;
  const inboundKey = fields.MsgId
    ? `message:${fields.MsgId}`
    : JSON.stringify([openid, type, fields.Event ?? '', fields.CreateTime || deliveryKey]);
  const content =
    type === 'text' ? (fields.Content ?? null) : type === 'image' ? (fields.PicUrl ?? null) : fields.Event;
  const now = new Date();
  return db.transaction(async (tx) => {
    await tx
      .insert(miniprogramKfSessions)
      .values({ accountId, openid, tenantId, lastMessageAt: now })
      .onConflictDoNothing({ target: [miniprogramKfSessions.accountId, miniprogramKfSessions.openid] });
    const [session] = await tx
      .select({ id: miniprogramKfSessions.id })
      .from(miniprogramKfSessions)
      .where(
        and(
          eq(miniprogramKfSessions.accountId, accountId),
          eq(miniprogramKfSessions.openid, openid),
          exactTenantCondition(miniprogramKfSessions.tenantId, tenantId),
        ),
      )
      .limit(1);
    const sessionId = requireRow(session, '客服会话不存在').id;
    const [inserted] = await tx
      .insert(miniprogramMessages)
      .values({
        accountId,
        sessionId,
        openid,
        inboundKey,
        direction: 'in',
        msgType: type,
        content,
        status: 'received',
        tenantId,
      })
      .onConflictDoNothing({ target: [miniprogramMessages.accountId, miniprogramMessages.inboundKey] })
      .returning({ id: miniprogramMessages.id });
    if (!inserted) return false;
    await tx
      .update(miniprogramKfSessions)
      .set({
        status: 'open',
        lastMessageAt: now,
        ...(type !== 'event' ? { unreadCount: sql`${miniprogramKfSessions.unreadCount} + 1` } : {}),
      })
      .where(
        and(eq(miniprogramKfSessions.id, sessionId), exactTenantCondition(miniprogramKfSessions.tenantId, tenantId)),
      );
    return true;
  });
}
