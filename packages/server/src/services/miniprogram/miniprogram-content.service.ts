import { listOrderBy } from '../../lib/list-order';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { db } from '../../db';
import { miniprogramContentChecks } from '../../db/schema';
import type { MiniprogramContentCheckRow } from '../../db/schema';
import { requireFirstRow } from '../../lib/db-assert';
import { listRows } from '../../lib/list-query';
import { buildWhere, keywordCondition, dateRangeConditions } from '../../lib/where-helpers';
import { exactTenantCondition, tenantScope } from '../../lib/tenant';
import { pickEntity } from '../../lib/entity-map';
import { mediaCheckAsync, miniProgramMsgSecCheck, WechatApiError } from '../../lib/wechat';
import type { QueryOutputOf } from '@zenith/shared/core';
import {
  miniprogramContentCheckSchema,
  type MediaCheckMiniprogramContentInput,
  type MiniprogramContentCheckResult,
  type TextCheckMiniprogramContentInput,
  type miniprogramContentCheckContract,
} from '@zenith/shared/miniprogram';
import { ensureMiniprogramAccountExists } from './miniprogram-account.service';

export function mapMiniprogramContentCheck(row: MiniprogramContentCheckRow) {
  return pickEntity(miniprogramContentCheckSchema, row);
}

export async function ensureMiniprogramContentCheckExists(id: number): Promise<MiniprogramContentCheckRow> {
  return requireFirstRow(
    db
      .select()
      .from(miniprogramContentChecks)
      .where(and(eq(miniprogramContentChecks.id, id), tenantScope(miniprogramContentChecks)))
      .limit(1),
    '内容安全检测记录不存在',
  );
}

export async function listMiniprogramContentChecks(q: QueryOutputOf<typeof miniprogramContentCheckContract.list>) {
  await ensureMiniprogramAccountExists(q.accountId);
  const where = buildWhere(
    eq(miniprogramContentChecks.accountId, q.accountId),
    tenantScope(miniprogramContentChecks),
    keywordCondition(
      q.keyword,
      [miniprogramContentChecks.openid, miniprogramContentChecks.content, miniprogramContentChecks.traceId],
      'ilike',
    ),
    q.targetType ? eq(miniprogramContentChecks.targetType, q.targetType) : undefined,
    q.result ? eq(miniprogramContentChecks.result, q.result) : undefined,
    ...dateRangeConditions(miniprogramContentChecks.createdAt, q.startTime, q.endTime),
  );
  return listRows({
    page: q.page,
    pageSize: q.pageSize,
    table: miniprogramContentChecks,
    where,
    orderBy: listOrderBy(q.sortBy ? miniprogramContentChecks[q.sortBy] : undefined, q.sortOrder, [
      desc(miniprogramContentChecks.id),
    ]),
    map: mapMiniprogramContentCheck,
  });
}

export async function getMiniprogramContentCheck(id: number) {
  return mapMiniprogramContentCheck(await ensureMiniprogramContentCheckExists(id));
}

function wechatErrorToHttp(err: unknown): never {
  if (err instanceof WechatApiError) throw new HTTPException(400, { message: err.message });
  throw new HTTPException(502, { message: '调用微信接口失败，请检查网络或稍后重试' });
}

/** 文本内容安全检测（v2 同步返回结果），成功 / 失败均落库 */
export async function textCheckMiniprogramContent(input: TextCheckMiniprogramContentInput) {
  const account = await ensureMiniprogramAccountExists(input.accountId);
  const credential = {
    id: account.id,
    appId: account.appId,
    appSecret: account.appSecret,
    scope: 'miniprogram' as const,
  };
  try {
    const checked = await miniProgramMsgSecCheck(credential, {
      content: input.content,
      openid: input.openid,
      scene: input.scene,
    });
    const [row] = await db
      .insert(miniprogramContentChecks)
      .values({
        accountId: input.accountId,
        openid: input.openid,
        scene: input.scene,
        targetType: 'text',
        content: input.content,
        result: checked.suggest,
        label: checked.label,
        tenantId: account.tenantId,
      })
      .returning();
    return mapMiniprogramContentCheck(row);
  } catch (err) {
    const message = err instanceof WechatApiError ? err.message : '调用微信接口失败，请检查网络或稍后重试';
    await db.insert(miniprogramContentChecks).values({
      accountId: input.accountId,
      openid: input.openid,
      scene: input.scene,
      targetType: 'text',
      content: input.content,
      result: 'failed',
      errMsg: message.slice(0, 500),
      tenantId: account.tenantId,
    });
    return wechatErrorToHttp(err);
  }
}

const MEDIA_TYPE_TARGET = { 1: 'image', 2: 'audio', 3: 'video' } as const;

/** 媒体内容安全异步检测：拿到 trace_id 后落库，结果由消息推送回调回写 */
export async function mediaCheckMiniprogramContent(input: MediaCheckMiniprogramContentInput) {
  const account = await ensureMiniprogramAccountExists(input.accountId);
  const credential = {
    id: account.id,
    appId: account.appId,
    appSecret: account.appSecret,
    scope: 'miniprogram' as const,
  };
  const targetType = MEDIA_TYPE_TARGET[input.mediaType as 1 | 2 | 3];
  try {
    const traceId = await mediaCheckAsync(credential, {
      mediaUrl: input.mediaUrl,
      mediaType: input.mediaType as 1 | 2 | 3,
      openid: input.openid,
      scene: input.scene,
    });
    const [row] = await db
      .insert(miniprogramContentChecks)
      .values({
        accountId: input.accountId,
        openid: input.openid,
        scene: input.scene,
        targetType,
        mediaUrl: input.mediaUrl,
        result: 'pending',
        traceId,
        tenantId: account.tenantId,
      })
      .returning();
    return mapMiniprogramContentCheck(row);
  } catch (err) {
    const message = err instanceof WechatApiError ? err.message : '调用微信接口失败，请检查网络或稍后重试';
    await db.insert(miniprogramContentChecks).values({
      accountId: input.accountId,
      openid: input.openid,
      scene: input.scene,
      targetType,
      mediaUrl: input.mediaUrl,
      result: 'failed',
      errMsg: message.slice(0, 500),
      tenantId: account.tenantId,
    });
    return wechatErrorToHttp(err);
  }
}

/** 消息推送 wxa_media_check 回调：按 trace_id 回写媒体检测结果（公开回调无租户上下文） */
export async function handleMiniprogramContentCheckCallback(
  accountId: number,
  tenantId: number | null,
  fields: Record<string, string>,
): Promise<boolean> {
  const traceId = fields.trace_id;
  if (!traceId) return false;
  const rawResult = fields.result;
  const errcode = fields.errcode;
  let result: MiniprogramContentCheckResult = 'review';
  if (rawResult === 'pass' || rawResult === 'review' || rawResult === 'risky') result = rawResult;
  else if (errcode && errcode !== '0') result = 'failed';
  const labelNum = fields.label ? Number(fields.label) : NaN;
  const [updated] = await db
    .update(miniprogramContentChecks)
    .set({
      result,
      label: Number.isFinite(labelNum) ? Math.trunc(labelNum) : null,
      errMsg: fields.errmsg ? fields.errmsg.slice(0, 500) : null,
      callbackAt: new Date(),
    })
    .where(
      and(
        eq(miniprogramContentChecks.accountId, accountId),
        eq(miniprogramContentChecks.traceId, traceId),
        exactTenantCondition(miniprogramContentChecks.tenantId, tenantId),
        isNull(miniprogramContentChecks.callbackAt),
      ),
    )
    .returning({ id: miniprogramContentChecks.id });
  return Boolean(updated);
}
