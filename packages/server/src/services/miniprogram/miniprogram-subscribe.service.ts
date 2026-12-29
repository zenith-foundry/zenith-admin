import { and, desc, eq, sql } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { db } from '../../db';
import {
  miniprogramSubscribeConsents,
  miniprogramSubscribeSends,
  miniprogramSubscribeTemplates,
  miniprogramUsers,
} from '../../db/schema';
import type {
  MiniprogramSubscribeSendRow,
  MiniprogramSubscribeTemplateRow,
  MiniprogramTemplateField,
} from '../../db/schema';
import { requireFirstRow, requireRow } from '../../lib/db-assert';
import { listRows } from '../../lib/list-query';
import { buildWhere, keywordCondition, dateRangeConditions } from '../../lib/where-helpers';
import { exactTenantCondition, tenantScope } from '../../lib/tenant';
import { pickEntity } from '../../lib/entity-map';
import { rethrowPgUniqueViolation } from '../../lib/db-errors';
import { getSubscribeTemplateList, sendSubscribeMessage, WechatApiError } from '../../lib/wechat';
import { mapWechatError } from '../../lib/wechat-error';
import type { QueryOutputOf } from '@zenith/shared/core';
import {
  miniprogramSubscribeSendSchema,
  miniprogramSubscribeTemplateSchema,
  type CreateMiniprogramSubscribeTemplateInput,
  type MiniprogramSyncResult,
  type ReportMiniprogramConsentInput,
  type SendMiniprogramSubscribeInput,
  type UpdateMiniprogramSubscribeTemplateInput,
  type miniprogramSubscribeSendContract,
  type miniprogramSubscribeTemplateContract,
} from '@zenith/shared/miniprogram';
import { ensureMiniprogramAccountExists } from './miniprogram-account.service';

export function mapMiniprogramSubscribeTemplate(row: MiniprogramSubscribeTemplateRow) {
  return pickEntity(miniprogramSubscribeTemplateSchema, row, { fields: row.fields ?? [] });
}

export function mapMiniprogramSubscribeSend(row: MiniprogramSubscribeSendRow) {
  return pickEntity(miniprogramSubscribeSendSchema, row, {
    data: (row.data ?? null) as Record<string, unknown> | null,
  });
}

export async function ensureMiniprogramSubscribeTemplateExists(id: number): Promise<MiniprogramSubscribeTemplateRow> {
  return requireFirstRow(
    db
      .select()
      .from(miniprogramSubscribeTemplates)
      .where(and(eq(miniprogramSubscribeTemplates.id, id), tenantScope(miniprogramSubscribeTemplates)))
      .limit(1),
    '订阅消息模板不存在',
  );
}

export async function listMiniprogramSubscribeTemplates(
  q: QueryOutputOf<typeof miniprogramSubscribeTemplateContract.list>,
) {
  await ensureMiniprogramAccountExists(q.accountId);
  const where = buildWhere(
    eq(miniprogramSubscribeTemplates.accountId, q.accountId),
    tenantScope(miniprogramSubscribeTemplates),
    keywordCondition(
      q.keyword,
      [miniprogramSubscribeTemplates.title, miniprogramSubscribeTemplates.templateId],
      'ilike',
    ),
    q.type ? eq(miniprogramSubscribeTemplates.type, q.type) : undefined,
    q.status ? eq(miniprogramSubscribeTemplates.status, q.status) : undefined,
  );
  return listRows({
    page: q.page,
    pageSize: q.pageSize,
    table: miniprogramSubscribeTemplates,
    where,
    orderBy: [miniprogramSubscribeTemplates.id],
    map: mapMiniprogramSubscribeTemplate,
  });
}

export async function getMiniprogramSubscribeTemplate(id: number) {
  return mapMiniprogramSubscribeTemplate(await ensureMiniprogramSubscribeTemplateExists(id));
}

export async function createMiniprogramSubscribeTemplate(data: CreateMiniprogramSubscribeTemplateInput) {
  const account = await ensureMiniprogramAccountExists(data.accountId);
  try {
    const [row] = await db
      .insert(miniprogramSubscribeTemplates)
      .values({
        accountId: data.accountId,
        templateId: data.templateId,
        title: data.title,
        type: data.type,
        fields: data.fields ?? [],
        status: data.status,
        remark: data.remark ?? null,
        tenantId: account.tenantId,
      })
      .returning();
    return mapMiniprogramSubscribeTemplate(row);
  } catch (err) {
    rethrowPgUniqueViolation(err, '该模板 ID 已存在');
  }
}

export async function updateMiniprogramSubscribeTemplate(id: number, data: UpdateMiniprogramSubscribeTemplateInput) {
  const existing = await ensureMiniprogramSubscribeTemplateExists(id);
  const patch: Partial<typeof miniprogramSubscribeTemplates.$inferInsert> = {};
  if (data.title !== undefined) patch.title = data.title;
  if (data.type !== undefined) patch.type = data.type;
  if (data.fields !== undefined) patch.fields = data.fields;
  if (data.status !== undefined) patch.status = data.status;
  if (data.remark !== undefined) patch.remark = data.remark;
  if (Object.keys(patch).length === 0) return mapMiniprogramSubscribeTemplate(existing);
  const [row] = await db
    .update(miniprogramSubscribeTemplates)
    .set(patch)
    .where(and(eq(miniprogramSubscribeTemplates.id, id), tenantScope(miniprogramSubscribeTemplates)))
    .returning();
  return mapMiniprogramSubscribeTemplate(requireRow(row, '订阅消息模板不存在'));
}

export async function deleteMiniprogramSubscribeTemplate(id: number) {
  await ensureMiniprogramSubscribeTemplateExists(id);
  await db.delete(miniprogramSubscribeTemplates).where(eq(miniprogramSubscribeTemplates.id, id));
}

function parseTemplateFields(content: string): MiniprogramTemplateField[] {
  const fields: MiniprogramTemplateField[] = [];
  const seen = new Set<string>();
  for (const line of content.split(/\r?\n/)) {
    const match = line.match(/^\s*(.*?)\s*\{\{([A-Za-z0-9_]+)\.DATA\}\}/);
    if (!match) continue;
    const key = match[2];
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const label = match[1].replace(/[:：]\s*$/, '').trim() || key;
    fields.push({ key, label: label.slice(0, 64) });
  }
  return fields;
}

/** 从微信同步订阅消息模板：新增缺失模板，更新标题 / 类型；已配置的字段映射不覆盖 */
export async function syncMiniprogramSubscribeTemplates(accountId: number): Promise<MiniprogramSyncResult> {
  const account = await ensureMiniprogramAccountExists(accountId);
  let templates;
  try {
    templates = await getSubscribeTemplateList({
      id: account.id,
      appId: account.appId,
      appSecret: account.appSecret,
      scope: 'miniprogram',
    });
  } catch (err) {
    return mapWechatError(err);
  }
  let created = 0;
  let updated = 0;
  await db.transaction(async (tx) => {
    for (const tpl of templates) {
      const [existing] = await tx
        .select({ id: miniprogramSubscribeTemplates.id, fields: miniprogramSubscribeTemplates.fields })
        .from(miniprogramSubscribeTemplates)
        .where(
          and(
            eq(miniprogramSubscribeTemplates.accountId, accountId),
            eq(miniprogramSubscribeTemplates.templateId, tpl.templateId),
          ),
        )
        .limit(1);
      if (existing) {
        const fields = existing.fields?.length ? existing.fields : parseTemplateFields(tpl.content);
        await tx
          .update(miniprogramSubscribeTemplates)
          .set({ title: tpl.title, type: tpl.type, fields })
          .where(eq(miniprogramSubscribeTemplates.id, existing.id));
        updated += 1;
      } else {
        await tx.insert(miniprogramSubscribeTemplates).values({
          accountId,
          templateId: tpl.templateId,
          title: tpl.title,
          type: tpl.type,
          fields: parseTemplateFields(tpl.content),
          status: 'enabled',
          tenantId: account.tenantId,
        });
        created += 1;
      }
    }
  });
  return { success: true, created, updated, total: templates.length };
}

function normalizeSubscribeData(input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.prototype.hasOwnProperty.call(value, 'value')
    ) {
      out[key] = value;
    } else if (value == null) {
      out[key] = { value: '' };
    } else if (typeof value === 'string') {
      out[key] = { value };
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      out[key] = { value: String(value) };
    } else {
      out[key] = { value: JSON.stringify(value) };
    }
  }
  return out;
}

export async function sendMiniprogramSubscribe(input: SendMiniprogramSubscribeInput) {
  const account = await ensureMiniprogramAccountExists(input.accountId);
  if (account.status === 'disabled') throw new HTTPException(400, { message: '小程序账号已停用，无法发送消息' });
  const [template] = await db
    .select()
    .from(miniprogramSubscribeTemplates)
    .where(
      and(
        eq(miniprogramSubscribeTemplates.accountId, input.accountId),
        eq(miniprogramSubscribeTemplates.templateId, input.templateId),
        tenantScope(miniprogramSubscribeTemplates),
      ),
    )
    .limit(1);
  if (!template) throw new HTTPException(400, { message: '模板不存在，请先同步或新增订阅消息模板' });
  if (template.status === 'disabled') throw new HTTPException(400, { message: '模板已停用，无法发送' });
  const [user] = await db
    .select({ id: miniprogramUsers.id, status: miniprogramUsers.status })
    .from(miniprogramUsers)
    .where(
      and(
        eq(miniprogramUsers.accountId, input.accountId),
        eq(miniprogramUsers.openid, input.openid),
        tenantScope(miniprogramUsers),
      ),
    )
    .limit(1);
  if (!user) throw new HTTPException(400, { message: '小程序用户不存在' });
  if (user.status === 'blacklisted') throw new HTTPException(400, { message: '该用户已被拉黑，无法发送' });

  const data = normalizeSubscribeData(input.data);
  const page = input.page;
  try {
    await sendSubscribeMessage(
      { id: account.id, appId: account.appId, appSecret: account.appSecret, scope: 'miniprogram' },
      {
        openid: input.openid,
        templateId: input.templateId,
        page: input.page,
        data,
      },
    );
    const [log] = await db
      .insert(miniprogramSubscribeSends)
      .values({
        accountId: input.accountId,
        templateId: input.templateId,
        openid: input.openid,
        page: page ?? null,
        data,
        status: 'success',
        tenantId: account.tenantId,
      })
      .returning();
    await db
      .update(miniprogramSubscribeConsents)
      .set({
        remainingCount: sql`greatest(${miniprogramSubscribeConsents.remainingCount} - 1, 0)`,
        lastUsedAt: new Date(),
      })
      .where(
        and(
          eq(miniprogramSubscribeConsents.accountId, input.accountId),
          eq(miniprogramSubscribeConsents.openid, input.openid),
          eq(miniprogramSubscribeConsents.templateId, input.templateId),
          tenantScope(miniprogramSubscribeConsents),
        ),
      );
    return mapMiniprogramSubscribeSend(log);
  } catch (err) {
    const message = err instanceof WechatApiError ? err.message : '调用微信接口失败，请检查网络或稍后重试';
    const errcode = err instanceof WechatApiError ? err.errcode : null;
    await db.insert(miniprogramSubscribeSends).values({
      accountId: input.accountId,
      templateId: input.templateId,
      openid: input.openid,
      page: page ?? null,
      data,
      status: 'failed',
      errcode,
      errMsg: message.slice(0, 500),
      tenantId: account.tenantId,
    });
    if (err instanceof WechatApiError) throw new HTTPException(400, { message: err.message });
    throw new HTTPException(502, { message: '调用微信接口失败，请检查网络或稍后重试' });
  }
}

export async function listMiniprogramSubscribeSends(q: QueryOutputOf<typeof miniprogramSubscribeSendContract.list>) {
  await ensureMiniprogramAccountExists(q.accountId);
  const where = buildWhere(
    eq(miniprogramSubscribeSends.accountId, q.accountId),
    tenantScope(miniprogramSubscribeSends),
    keywordCondition(q.keyword, [miniprogramSubscribeSends.openid, miniprogramSubscribeSends.templateId], 'ilike'),
    q.status ? eq(miniprogramSubscribeSends.status, q.status) : undefined,
    ...dateRangeConditions(miniprogramSubscribeSends.createdAt, q.startTime, q.endTime),
  );
  return listRows({
    page: q.page,
    pageSize: q.pageSize,
    table: miniprogramSubscribeSends,
    where,
    orderBy: [desc(miniprogramSubscribeSends.id)],
    map: mapMiniprogramSubscribeSend,
  });
}

export async function reportMiniprogramConsent(
  accountId: number,
  member: { memberId: number; tenantId?: number | null },
  input: ReportMiniprogramConsentInput,
) {
  const account = await ensureMiniprogramAccountExists(accountId);
  if (account.tenantId !== (member.tenantId ?? null) || account.status !== 'enabled') {
    throw new HTTPException(404, { message: '小程序账号不可用' });
  }
  const [user] = await db
    .select({ openid: miniprogramUsers.openid })
    .from(miniprogramUsers)
    .where(
      and(
        eq(miniprogramUsers.accountId, accountId),
        eq(miniprogramUsers.openid, input.openid),
        eq(miniprogramUsers.memberId, member.memberId),
        eq(miniprogramUsers.status, 'active'),
        exactTenantCondition(miniprogramUsers.tenantId, account.tenantId),
      ),
    )
    .limit(1);
  if (!user) throw new HTTPException(403, { message: '当前会员未绑定该小程序用户' });
  const [row] = await db
    .insert(miniprogramSubscribeConsents)
    .values({
      accountId,
      openid: user.openid,
      templateId: input.templateId,
      remainingCount: 1,
      grantedAt: new Date(),
      tenantId: account.tenantId,
    })
    .onConflictDoUpdate({
      target: [
        miniprogramSubscribeConsents.accountId,
        miniprogramSubscribeConsents.openid,
        miniprogramSubscribeConsents.templateId,
      ],
      set: {
        remainingCount: sql`${miniprogramSubscribeConsents.remainingCount} + 1`,
        grantedAt: new Date(),
      },
    })
    .returning();
  return {
    accountId,
    openid: user.openid,
    templateId: input.templateId,
    remainingCount: row.remainingCount,
  };
}
