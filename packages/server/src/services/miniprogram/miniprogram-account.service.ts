import { listOrderBy } from '../../lib/list-order';
import { eq, and, or } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { db } from '../../db';
import { miniprogramAccounts, paymentChannelConfigs } from '../../db/schema';
import type { MiniprogramAccountRow } from '../../db/schema';
import { requireFirstRow } from '../../lib/db-assert';
import { listRows } from '../../lib/list-query';
import { buildWhere, keywordCondition, dateRangeConditions } from '../../lib/where-helpers';
import { formatTimestamps } from '../../lib/datetime';
import { tenantScope, currentCreateTenantId, exactTenantCondition } from '../../lib/tenant';
import { clearDefaultFlag } from '../../lib/default-flag';
import { rethrowPgUniqueViolation } from '../../lib/db-errors';
import { refreshMpAccessToken, WechatApiError } from '../../lib/wechat';
import type { DbExecutor } from '../../db/types';
import { SECRET_PLACEHOLDER, type QueryOutputOf } from '@zenith/shared/core';
import {
  isValidMiniprogramEncodingAesKey,
  type CreateMiniprogramAccountInput,
  type UpdateMiniprogramAccountInput,
  type miniprogramAccountContract,
} from '@zenith/shared/miniprogram';

/** 列表 / 详情 / 写接口默认掩码：appSecret / token / encodingAesKey 一律不直接返回；看明文走 server-config 端点 */
export function mapMiniprogramAccountSafe(row: MiniprogramAccountRow) {
  return {
    id: row.id,
    name: row.name,
    appId: row.appId,
    appSecret: row.appSecret ? SECRET_PLACEHOLDER : '',
    originalId: row.originalId ?? null,
    category: row.category ?? null,
    token: row.token ? SECRET_PLACEHOLDER : '',
    encodingAesKey: row.encodingAesKey ? SECRET_PLACEHOLDER : null,
    encryptMode: row.encryptMode,
    isDefault: row.isDefault,
    autoCreateMember: row.autoCreateMember,
    contentCheckEnabled: row.contentCheckEnabled,
    status: row.status,
    remark: row.remark ?? null,
    createdBy: row.createdBy ?? null,
    updatedBy: row.updatedBy ?? null,
    ...formatTimestamps(row),
  };
}

/** 编辑回填：appSecret 留空，前端不提交即保持原值 */
export function mapMiniprogramAccountForEdit(row: MiniprogramAccountRow) {
  return { ...mapMiniprogramAccountSafe(row), appSecret: '' };
}

export async function ensureMiniprogramAccountExists(id: number): Promise<MiniprogramAccountRow> {
  return requireFirstRow(
    db
      .select()
      .from(miniprogramAccounts)
      .where(and(eq(miniprogramAccounts.id, id), tenantScope(miniprogramAccounts)))
      .limit(1),
    '小程序账号不存在',
  );
}

export async function requireEnabledMiniprogramAccount(id: number): Promise<MiniprogramAccountRow> {
  const account = await ensureMiniprogramAccountExists(id);
  if (account.status !== 'enabled') throw new HTTPException(400, { message: '小程序账号已停用' });
  return account;
}

/** 公开回调 / 登录专用：按账号 id 读取凭证与配置（不做租户过滤，调用方无登录上下文） */
export async function getMiniprogramAccountForPublic(id: number): Promise<MiniprogramAccountRow | null> {
  const [row] = await db.select().from(miniprogramAccounts).where(eq(miniprogramAccounts.id, id)).limit(1);
  return row ?? null;
}

export async function listMiniprogramAccountOptions() {
  return db
    .select({
      id: miniprogramAccounts.id,
      name: miniprogramAccounts.name,
      status: miniprogramAccounts.status,
      isDefault: miniprogramAccounts.isDefault,
    })
    .from(miniprogramAccounts)
    .where(tenantScope(miniprogramAccounts))
    .orderBy(miniprogramAccounts.name, miniprogramAccounts.id);
}

export async function listMiniprogramAccounts(q: QueryOutputOf<typeof miniprogramAccountContract.list>) {
  const where = buildWhere(
    tenantScope(miniprogramAccounts),
    keywordCondition(
      q.keyword,
      [miniprogramAccounts.name, miniprogramAccounts.appId, miniprogramAccounts.originalId],
      'ilike',
    ),
    q.status ? eq(miniprogramAccounts.status, q.status) : undefined,
    ...dateRangeConditions(miniprogramAccounts.createdAt, q.startTime, q.endTime),
  );
  return listRows({
    page: q.page,
    pageSize: q.pageSize,
    table: miniprogramAccounts,
    where,
    orderBy: listOrderBy(q.sortBy ? miniprogramAccounts[q.sortBy] : undefined, q.sortOrder, [miniprogramAccounts.id]),
    map: mapMiniprogramAccountSafe,
  });
}

export async function getMiniprogramAccount(id: number) {
  return mapMiniprogramAccountForEdit(await ensureMiniprogramAccountExists(id));
}

export async function getMiniprogramAccountBeforeAudit(id: number) {
  return mapMiniprogramAccountSafe(await ensureMiniprogramAccountExists(id));
}

export async function getMiniprogramAccountDefaultAudit(id: number) {
  const target = await ensureMiniprogramAccountExists(id);
  const tenantCond = exactTenantCondition(miniprogramAccounts.tenantId, target.tenantId);
  const rows = await db
    .select()
    .from(miniprogramAccounts)
    .where(and(tenantCond, or(eq(miniprogramAccounts.isDefault, true), eq(miniprogramAccounts.id, id))))
    .orderBy(miniprogramAccounts.id);
  return {
    targetId: id,
    tenantId: target.tenantId,
    accounts: rows.map(mapMiniprogramAccountSafe),
  };
}

async function clearOtherDefaults(executor: DbExecutor, tenantId: number | null): Promise<void> {
  await clearDefaultFlag(
    executor,
    miniprogramAccounts,
    and(eq(miniprogramAccounts.isDefault, true), exactTenantCondition(miniprogramAccounts.tenantId, tenantId)),
  );
}

/** 兼容 / 安全模式下必须配置合法 EncodingAESKey，否则回调解密会失败 */
export function assertMiniprogramEncryptConfig(encryptMode: string, encodingAesKey: string | null | undefined): void {
  if (encryptMode !== 'plaintext' && !isValidMiniprogramEncodingAesKey(encodingAesKey)) {
    throw new HTTPException(400, { message: '兼容/安全模式下 EncodingAESKey 必须为 43 字符' });
  }
}

export async function createMiniprogramAccount(data: CreateMiniprogramAccountInput) {
  assertMiniprogramEncryptConfig(data.encryptMode, data.encodingAesKey);
  try {
    return await db.transaction(async (tx) => {
      const tenantId = currentCreateTenantId();
      if (data.isDefault) await clearOtherDefaults(tx, tenantId);
      const [row] = await tx
        .insert(miniprogramAccounts)
        .values({
          name: data.name,
          appId: data.appId,
          appSecret: data.appSecret,
          originalId: data.originalId ?? null,
          category: data.category ?? null,
          token: data.token,
          encodingAesKey: data.encodingAesKey ?? null,
          encryptMode: data.encryptMode,
          isDefault: data.isDefault,
          autoCreateMember: data.autoCreateMember,
          contentCheckEnabled: data.contentCheckEnabled,
          status: data.status,
          remark: data.remark ?? null,
          tenantId,
        })
        .returning();
      return mapMiniprogramAccountSafe(row);
    });
  } catch (err) {
    rethrowPgUniqueViolation(err, '该 AppID 已存在');
  }
}

export async function updateMiniprogramAccount(id: number, data: UpdateMiniprogramAccountInput) {
  const existing = await ensureMiniprogramAccountExists(id);
  const patch: Partial<typeof miniprogramAccounts.$inferInsert> = { ...data };
  if (!data.appSecret || data.appSecret === SECRET_PLACEHOLDER) delete patch.appSecret;
  if (!data.token || data.token === SECRET_PLACEHOLDER) delete patch.token;
  if (!data.encodingAesKey || data.encodingAesKey === SECRET_PLACEHOLDER) delete patch.encodingAesKey;
  assertMiniprogramEncryptConfig(
    (patch.encryptMode ?? existing.encryptMode) as string,
    (patch.encodingAesKey ?? existing.encodingAesKey) as string | null | undefined,
  );
  if (Object.keys(patch).length === 0) return mapMiniprogramAccountSafe(existing);
  try {
    const row = await db.transaction(async (tx) => {
      if (data.isDefault === true) await clearOtherDefaults(tx, existing.tenantId);
      const [updated] = await tx
        .update(miniprogramAccounts)
        .set(patch)
        .where(eq(miniprogramAccounts.id, id))
        .returning();
      return updated;
    });
    return mapMiniprogramAccountSafe(row);
  } catch (err) {
    rethrowPgUniqueViolation(err, '该 AppID 已存在');
  }
}

export async function deleteMiniprogramAccount(id: number) {
  await ensureMiniprogramAccountExists(id);
  await db.delete(miniprogramAccounts).where(eq(miniprogramAccounts.id, id));
}

/** 消息推送配置明文：仅 miniprogram:account:token 权限可读 */
export async function getMiniprogramServerConfig(id: number) {
  const row = await ensureMiniprogramAccountExists(id);
  return {
    accountId: row.id,
    appId: row.appId,
    token: row.token,
    encodingAesKey: row.encodingAesKey ?? null,
    encryptMode: row.encryptMode,
  };
}

/** 支付配置校验：列出当前租户下 wechatAppId 等于该小程序 AppID 的微信支付渠道配置 */
export async function getMiniprogramPaymentBinding(id: number) {
  const account = await ensureMiniprogramAccountExists(id);
  const rows = await db
    .select({
      id: paymentChannelConfigs.id,
      name: paymentChannelConfigs.name,
      sandbox: paymentChannelConfigs.sandbox,
      isDefault: paymentChannelConfigs.isDefault,
    })
    .from(paymentChannelConfigs)
    .where(
      and(
        eq(paymentChannelConfigs.channel, 'wechat'),
        eq(paymentChannelConfigs.wechatAppId, account.appId),
        eq(paymentChannelConfigs.status, 'enabled'),
        exactTenantCondition(paymentChannelConfigs.tenantId, account.tenantId),
      ),
    )
    .orderBy(paymentChannelConfigs.id);
  const configs = rows.map((row) => ({
    id: row.id,
    name: row.name,
    environment: row.sandbox ? 'sandbox' : 'production',
    isDefault: row.isDefault,
  }));
  return { appId: account.appId, matchedCount: configs.length, configs };
}

export async function setMiniprogramAccountDefault(id: number) {
  const row = await ensureMiniprogramAccountExists(id);
  await db.transaction(async (tx) => {
    await clearOtherDefaults(tx, row.tenantId);
    await tx.update(miniprogramAccounts).set({ isDefault: true }).where(eq(miniprogramAccounts.id, id));
  });
  return mapMiniprogramAccountSafe({ ...row, isDefault: true });
}

/** 测试连接：用 AppID/AppSecret 向微信换取 access_token */
export async function testMiniprogramAccountConnection(id: number): Promise<{ success: boolean; message: string }> {
  const row = await ensureMiniprogramAccountExists(id);
  if (!row.appSecret) throw new HTTPException(400, { message: '请先配置 AppSecret' });
  try {
    await refreshMpAccessToken({
      id: row.id,
      appId: row.appId,
      appSecret: row.appSecret,
      scope: 'miniprogram',
    });
    return { success: true, message: '连接成功：access_token 已获取并缓存' };
  } catch (err) {
    if (err instanceof WechatApiError) throw new HTTPException(400, { message: err.message });
    throw new HTTPException(502, { message: '调用微信接口失败，请检查网络或稍后重试' });
  }
}
