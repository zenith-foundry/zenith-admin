import { listOrderBy } from '../../lib/list-order';
import { and, desc, eq, getTableColumns, sql } from 'drizzle-orm';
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
import { buildListResult } from '../../lib/list-query';
import { buildWhere, keywordCondition, dateRangeConditions, withPagination } from '../../lib/where-helpers';
import { exactTenantCondition, tenantScope } from '../../lib/tenant';
import { pickEntity } from '../../lib/entity-map';
import { defineCrudService } from '../../lib/crud-service';
import { getSubscribeTemplateList, WechatApiError } from '../../lib/wechat';
import { deliverMiniprogramSubscription } from '../../lib/wechat/miniprogram-delivery';
import { mapWechatError } from '../../lib/wechat-error';
import type { QueryOutputOf } from '@zenith/shared/core';
import {
  miniprogramSubscribeSendSchema,
  miniprogramSubscribeSendListItemSchema,
  miniprogramSubscribeTemplateSchema,
  type MiniprogramSyncResult,
  type ReportMiniprogramConsentInput,
  type SendMiniprogramSubscribeInput,
  type UpdateMiniprogramSubscribeTemplateInput,
  type miniprogramSubscribeSendContract,
  miniprogramSubscribeTemplateContract,
} from '@zenith/shared/miniprogram';
import { ensureMiniprogramAccountExists, requireEnabledMiniprogramAccount } from './miniprogram-account.service';

export function mapMiniprogramSubscribeTemplate(row: MiniprogramSubscribeTemplateRow) {
  return pickEntity(miniprogramSubscribeTemplateSchema, row, { fields: row.fields ?? [] });
}

export function mapMiniprogramSubscribeSend(row: MiniprogramSubscribeSendRow) {
  return pickEntity(miniprogramSubscribeSendSchema, row, {
    data: (row.data ?? null) as Record<string, unknown> | null,
  });
}

const subscribeTemplates = defineCrudService(miniprogramSubscribeTemplateContract, {
  table: miniprogramSubscribeTemplates,
  tenant: true,
  notFound: '订阅消息模板不存在',
  unique: '该模板 ID 已存在',
  map: mapMiniprogramSubscribeTemplate,
  list: (query) => ({
    where: [
      eq(miniprogramSubscribeTemplates.accountId, query.accountId),
      keywordCondition(
        query.keyword,
        [miniprogramSubscribeTemplates.title, miniprogramSubscribeTemplates.templateId],
        'ilike',
      ),
      query.type ? eq(miniprogramSubscribeTemplates.type, query.type) : undefined,
      query.status ? eq(miniprogramSubscribeTemplates.status, query.status) : undefined,
    ],
    orderBy: [miniprogramSubscribeTemplates.id],
  }),
  create: {
    toRow: async (data) => ({ ...data, tenantId: (await ensureMiniprogramAccountExists(data.accountId)).tenantId }),
  },
});

export const {
  get: getMiniprogramSubscribeTemplate,
  create: createMiniprogramSubscribeTemplate,
  remove: deleteMiniprogramSubscribeTemplate,
} = subscribeTemplates;

export async function listMiniprogramSubscribeTemplates(
  query: QueryOutputOf<typeof miniprogramSubscribeTemplateContract.list>,
) {
  await ensureMiniprogramAccountExists(query.accountId);
  return subscribeTemplates.list(query);
}

export async function findMiniprogramTemplate(account: { id: number; tenantId: number | null }, templateId: string) {
  const [template] = await db
    .select()
    .from(miniprogramSubscribeTemplates)
    .where(
      and(
        eq(miniprogramSubscribeTemplates.accountId, account.id),
        eq(miniprogramSubscribeTemplates.templateId, templateId),
        exactTenantCondition(miniprogramSubscribeTemplates.tenantId, account.tenantId),
      ),
    )
    .limit(1);
  return template ?? null;
}

export function updateMiniprogramSubscribeTemplate(id: number, data: UpdateMiniprogramSubscribeTemplateInput) {
  return Object.values(data).some((value) => value !== undefined)
    ? subscribeTemplates.update(id, data)
    : subscribeTemplates.get(id);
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
  const account = await requireEnabledMiniprogramAccount(accountId);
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

export async function sendMiniprogramSubscribe(input: SendMiniprogramSubscribeInput, dispatchKey: string) {
  const account = await requireEnabledMiniprogramAccount(input.accountId);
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

  try {
    const { page: messagePage } = input;
    const sent = await deliverMiniprogramSubscription(
      { ...account, scope: 'miniprogram' },
      {
        accountId: account.id,
        templateId: input.templateId,
        openid: input.openid,
        page: messagePage ?? null,
        data: normalizeSubscribeData(input.data),
        tenantId: account.tenantId,
        dispatchKey,
      },
    );
    return mapMiniprogramSubscribeSend(sent);
  } catch (err) {
    if (err instanceof WechatApiError) return mapWechatError(err);
    throw err;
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
  return buildListResult({
    page: q.page,
    pageSize: q.pageSize,
    count: () => db.$count(miniprogramSubscribeSends, where),
    rows: () => {
      const { data: _data, dispatchKey: _dispatchKey, ...columns } = getTableColumns(miniprogramSubscribeSends);
      const order = listOrderBy(q.sortBy ? miniprogramSubscribeSends[q.sortBy] : undefined, q.sortOrder, [
        desc(miniprogramSubscribeSends.id),
      ]);
      return withPagination(
        db
          .select(columns)
          .from(miniprogramSubscribeSends)
          .where(where)
          .orderBy(...order)
          .$dynamic(),
        q.page,
        q.pageSize,
      );
    },
    map: (row) => pickEntity(miniprogramSubscribeSendListItemSchema, row),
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
  const template = await findMiniprogramTemplate(account, input.templateId);
  if (!template || template.status !== 'enabled') {
    throw new HTTPException(400, { message: '该小程序没有可用的订阅消息模板' });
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
