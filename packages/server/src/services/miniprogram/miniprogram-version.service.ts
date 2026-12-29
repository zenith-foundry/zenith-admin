import { listOrderBy } from '../../lib/list-order';
import { and, desc, eq, ne, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { HTTPException } from 'hono/http-exception';
import { db } from '../../db';
import { miniprogramAccounts, miniprogramTesters, miniprogramVersions } from '../../db/schema';
import type { MiniprogramAccountRow, MiniprogramTesterRow, MiniprogramVersionRow } from '../../db/schema';
import type { DbExecutor } from '../../db/types';
import { requireFirstRow, requireRow } from '../../lib/db-assert';
import { config } from '../../config';
import redis from '../../lib/redis';
import logger from '../../lib/logger';
import { listRows } from '../../lib/list-query';
import { buildWhere, keywordCondition, dateRangeConditions } from '../../lib/where-helpers';
import { exactTenantCondition, tenantScope } from '../../lib/tenant';
import { pickEntity } from '../../lib/entity-map';
import { rethrowPgUniqueViolation } from '../../lib/db-errors';
import {
  bindTester as wechatBindTester,
  cancelAudit as wechatCancelAudit,
  getAuditStatus as wechatGetAuditStatus,
  getReleasedMiniProgramVersion,
  grayRelease as wechatGrayRelease,
  releaseCode as wechatReleaseCode,
  revertGrayRelease as wechatRevertGrayRelease,
  rollbackRelease as wechatRollbackRelease,
  submitAudit as wechatSubmitAudit,
  unbindTester as wechatUnbindTester,
} from '../../lib/wechat';
import { isSandboxAccount } from '../../lib/wechat/sandbox';
import { mapWechatError } from '../../lib/wechat-error';
import type { QueryOutputOf } from '@zenith/shared/core';
import {
  miniprogramTesterSchema,
  miniprogramVersionSchema,
  type CreateMiniprogramTesterInput,
  type CreateMiniprogramVersionInput,
  type GrayReleaseMiniprogramVersionInput,
  type MiniprogramAuditStatus,
  type RollbackMiniprogramVersionInput,
  type miniprogramTesterContract,
  type miniprogramVersionContract,
} from '@zenith/shared/miniprogram';
import { ensureMiniprogramAccountExists, requireEnabledMiniprogramAccount } from './miniprogram-account.service';

export function mapMiniprogramVersion(row: MiniprogramVersionRow, onlineVersion: string | null = null) {
  return pickEntity(miniprogramVersionSchema, row, {
    grayPlan: row.grayPlan ?? null,
    isOnline: row.version === onlineVersion,
  });
}

export function mapMiniprogramTester(row: MiniprogramTesterRow) {
  return pickEntity(miniprogramTesterSchema, row);
}

function credential(account: { id: number; appId: string; appSecret: string }) {
  return { id: account.id, appId: account.appId, appSecret: account.appSecret, scope: 'miniprogram' as const };
}

// ─── 版本 ────────────────────────────────────────────────────────────────────

export async function ensureMiniprogramVersionExists(id: number): Promise<MiniprogramVersionRow> {
  return requireFirstRow(
    db
      .select()
      .from(miniprogramVersions)
      .where(and(eq(miniprogramVersions.id, id), tenantScope(miniprogramVersions)))
      .limit(1),
    '小程序版本不存在',
  );
}

export async function withMiniprogramVersionOperation<T>(id: number, run: () => Promise<T>): Promise<T> {
  const { accountId } = await ensureMiniprogramVersionExists(id);
  return withAccountVersionOperation(accountId, run);
}

async function withAccountVersionOperation<T>(accountId: number, run: () => Promise<T>): Promise<T> {
  const key = `${config.redis.keyPrefix}miniprogram:version-operation:${accountId}`;
  const owner = randomUUID();
  // 微信调用有固定超时。租约覆盖外呼和结果写入，避免在等待微信时占用数据库事务。
  if (!(await redis.set(key, owner, 'EX', 120, 'NX'))) {
    throw new HTTPException(409, { message: '该小程序已有版本操作进行中，请稍后重试' });
  }
  try {
    return await run();
  } finally {
    await redis
      .eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end", 1, key, owner)
      .catch((err: unknown) => logger.warn({ err, accountId }, '小程序版本操作租约释放失败'));
  }
}

function versionsForAccount(account: MiniprogramAccountRow) {
  return and(
    eq(miniprogramVersions.accountId, account.id),
    exactTenantCondition(miniprogramVersions.tenantId, account.tenantId),
  );
}

async function setOnlineVersion(tx: DbExecutor, account: MiniprogramAccountRow, version: string | null) {
  await tx
    .update(miniprogramAccounts)
    .set({ onlineVersion: version })
    .where(
      and(eq(miniprogramAccounts.id, account.id), exactTenantCondition(miniprogramAccounts.tenantId, account.tenantId)),
    );
  if (version) {
    await tx
      .update(miniprogramVersions)
      .set({
        releaseStatus: 'released',
        grayPlan: null,
        releasedAt: sql`coalesce(${miniprogramVersions.releasedAt}, now())`,
      })
      .where(and(versionsForAccount(account), eq(miniprogramVersions.version, version)));
  }
}

async function previousSandboxVersion(account: MiniprogramAccountRow, excluded: string | null) {
  const [previous] = await db
    .select({ version: miniprogramVersions.version })
    .from(miniprogramVersions)
    .where(
      buildWhere(
        versionsForAccount(account),
        eq(miniprogramVersions.releaseStatus, 'released'),
        excluded ? ne(miniprogramVersions.version, excluded) : undefined,
      ),
    )
    .orderBy(sql`${miniprogramVersions.releasedAt} desc nulls last`, desc(miniprogramVersions.id))
    .limit(1);
  return previous?.version ?? null;
}

export async function syncMiniprogramOnlineVersion(accountId: number) {
  await ensureMiniprogramAccountExists(accountId);
  return withAccountVersionOperation(accountId, async () => {
    const account = await ensureMiniprogramAccountExists(accountId);
    let onlineVersion: string | null;
    try {
      onlineVersion = isSandboxAccount(account)
        ? (account.onlineVersion ?? (await previousSandboxVersion(account, null)))
        : await getReleasedMiniProgramVersion(credential(account));
    } catch (err) {
      return mapWechatError(err);
    }
    await db.transaction((tx) => setOnlineVersion(tx, account, onlineVersion));
    return { accountId, onlineVersion };
  });
}

async function readOnlineAfterChange(account: MiniprogramAccountRow, sandboxVersion: string | null) {
  if (isSandboxAccount(account)) return sandboxVersion;
  try {
    return await getReleasedMiniProgramVersion(credential(account));
  } catch (err) {
    logger.warn({ err, accountId: account.id }, '微信版本变更已受理，线上版本待同步');
    return null;
  }
}

function expectedVersion(row: MiniprogramVersionRow) {
  return and(
    eq(miniprogramVersions.id, row.id),
    eq(miniprogramVersions.auditStatus, row.auditStatus),
    eq(miniprogramVersions.releaseStatus, row.releaseStatus),
    tenantScope(miniprogramVersions),
  );
}

export async function listMiniprogramVersions(q: QueryOutputOf<typeof miniprogramVersionContract.list>) {
  const account = await ensureMiniprogramAccountExists(q.accountId);
  const where = buildWhere(
    eq(miniprogramVersions.accountId, q.accountId),
    tenantScope(miniprogramVersions),
    keywordCondition(q.keyword, [miniprogramVersions.version, miniprogramVersions.description], 'ilike'),
    q.auditStatus ? eq(miniprogramVersions.auditStatus, q.auditStatus) : undefined,
    q.releaseStatus ? eq(miniprogramVersions.releaseStatus, q.releaseStatus) : undefined,
    ...dateRangeConditions(miniprogramVersions.createdAt, q.startTime, q.endTime),
  );
  return listRows({
    page: q.page,
    pageSize: q.pageSize,
    table: miniprogramVersions,
    where,
    orderBy: listOrderBy(q.sortBy ? miniprogramVersions[q.sortBy] : undefined, q.sortOrder, [
      desc(miniprogramVersions.id),
    ]),
    map: (row) => mapMiniprogramVersion(row, account.onlineVersion),
  });
}

export async function getMiniprogramVersion(id: number) {
  const row = await ensureMiniprogramVersionExists(id);
  return mapMiniprogramVersion(row, (await ensureMiniprogramAccountExists(row.accountId)).onlineVersion);
}

export async function createMiniprogramVersion(data: CreateMiniprogramVersionInput) {
  const account = await ensureMiniprogramAccountExists(data.accountId);
  try {
    const [row] = await db
      .insert(miniprogramVersions)
      .values({
        accountId: data.accountId,
        version: data.version,
        description: data.description ?? null,
        tenantId: account.tenantId,
      })
      .returning();
    return mapMiniprogramVersion(row);
  } catch (err) {
    rethrowPgUniqueViolation(err, '该版本号已存在');
  }
}

export async function deleteMiniprogramVersion(id: number) {
  const row = await ensureMiniprogramVersionExists(id);
  if (row.releaseStatus === 'released' || row.releaseStatus === 'gray') {
    throw new HTTPException(400, { message: '已发布或灰度中的版本不可删除' });
  }
  await db.delete(miniprogramVersions).where(eq(miniprogramVersions.id, id));
}

export async function submitMiniprogramVersionAudit(id: number) {
  const row = await ensureMiniprogramVersionExists(id);
  if (row.auditStatus === 'auditing') throw new HTTPException(400, { message: '该版本正在审核中，请勿重复提交' });
  if (row.auditStatus === 'pass') throw new HTTPException(400, { message: '该版本已通过审核' });
  if (row.releaseStatus === 'released' || row.releaseStatus === 'gray') {
    throw new HTTPException(400, { message: '该版本已发布，无需重复提审' });
  }
  const account = await requireEnabledMiniprogramAccount(row.accountId);
  let auditId: string;
  try {
    auditId = await wechatSubmitAudit(credential(account), { versionDesc: row.description ?? undefined });
  } catch (err) {
    return mapWechatError(err);
  }
  const now = new Date();
  const [updated] = await db
    .update(miniprogramVersions)
    .set({
      auditId,
      auditStatus: 'auditing',
      auditReason: null,
      submittedAt: now,
      auditedAt: null,
    })
    .where(expectedVersion(row))
    .returning();
  return mapMiniprogramVersion(requireRow(updated, '版本状态已变化，请核对微信侧状态', 409));
}

export async function syncMiniprogramVersionAudit(id: number) {
  const row = await ensureMiniprogramVersionExists(id);
  if (!row.auditId) throw new HTTPException(400, { message: '该版本尚未提交审核' });
  const account = await ensureMiniprogramAccountExists(row.accountId);
  let result: { status: number; reason: string };
  try {
    result = await wechatGetAuditStatus(credential(account), row.auditId);
  } catch (err) {
    return mapWechatError(err);
  }
  let auditStatus: MiniprogramAuditStatus = 'auditing';
  if (result.status === 0) auditStatus = 'pass';
  else if (result.status === 1) auditStatus = 'reject';
  const now = new Date();
  const [updated] = await db
    .update(miniprogramVersions)
    .set({
      auditStatus,
      auditReason: result.reason ? result.reason.slice(0, 500) : null,
      auditedAt: auditStatus === 'auditing' ? null : now,
    })
    .where(expectedVersion(row))
    .returning();
  return mapMiniprogramVersion(requireRow(updated, '版本状态已变化，请核对微信侧状态', 409));
}

export async function cancelMiniprogramVersionAudit(id: number) {
  const row = await ensureMiniprogramVersionExists(id);
  if (row.auditStatus !== 'auditing') throw new HTTPException(400, { message: '仅审核中的版本支持撤回' });
  const account = await ensureMiniprogramAccountExists(row.accountId);
  try {
    await wechatCancelAudit(credential(account));
  } catch (err) {
    return mapWechatError(err);
  }
  const [updated] = await db
    .update(miniprogramVersions)
    .set({ auditStatus: 'cancelled', auditedAt: new Date() })
    .where(expectedVersion(row))
    .returning();
  return mapMiniprogramVersion(requireRow(updated, '版本状态已变化，请核对微信侧状态', 409));
}

export async function releaseMiniprogramVersion(id: number) {
  const row = await ensureMiniprogramVersionExists(id);
  if (row.auditStatus !== 'pass') throw new HTTPException(400, { message: '版本需审核通过后才能发布' });
  if (row.releaseStatus === 'released') throw new HTTPException(400, { message: '该版本已发布' });
  const account = await requireEnabledMiniprogramAccount(row.accountId);
  try {
    await wechatReleaseCode(credential(account));
  } catch (err) {
    return mapWechatError(err);
  }
  const onlineVersion = await readOnlineAfterChange(account, row.version);
  await db.transaction((tx) => setOnlineVersion(tx, account, onlineVersion));
  return getMiniprogramVersion(id);
}

export async function grayReleaseMiniprogramVersion(id: number, input: GrayReleaseMiniprogramVersionInput) {
  const row = await ensureMiniprogramVersionExists(id);
  if (row.auditStatus !== 'pass') throw new HTTPException(400, { message: '版本需审核通过后才能灰度发布' });
  if (row.releaseStatus === 'released') throw new HTTPException(400, { message: '该版本已全量发布' });
  const account = await requireEnabledMiniprogramAccount(row.accountId);
  try {
    await wechatGrayRelease(credential(account), {
      grayPercentage: input.grayPercentage,
      supportDebugerFirst: input.supportDebugerFirst,
      supportExperiencerFirst: input.supportExperiencerFirst,
    });
  } catch (err) {
    return mapWechatError(err);
  }
  const [updated] = await db
    .update(miniprogramVersions)
    .set({
      releaseStatus: 'gray',
      grayPlan: {
        grayPercentage: input.grayPercentage,
        supportDebugerFirst: input.supportDebugerFirst,
        supportExperiencerFirst: input.supportExperiencerFirst,
      },
      releasedAt: new Date(),
    })
    .where(expectedVersion(row))
    .returning();
  return mapMiniprogramVersion(requireRow(updated, '版本状态已变化，请核对微信侧状态', 409));
}

export async function revertGrayMiniprogramVersion(id: number) {
  const row = await ensureMiniprogramVersionExists(id);
  if (row.releaseStatus !== 'gray') throw new HTTPException(400, { message: '当前版本未处于灰度发布中' });
  const account = await ensureMiniprogramAccountExists(row.accountId);
  try {
    await wechatRevertGrayRelease(credential(account));
  } catch (err) {
    return mapWechatError(err);
  }
  const [updated] = await db
    .update(miniprogramVersions)
    .set({ releaseStatus: 'unreleased', grayPlan: null })
    .where(expectedVersion(row))
    .returning();
  return mapMiniprogramVersion(requireRow(updated, '版本状态已变化，请核对微信侧状态', 409));
}

export async function rollbackMiniprogramVersion(id: number, input: RollbackMiniprogramVersionInput) {
  const row = await ensureMiniprogramVersionExists(id);
  const account = await ensureMiniprogramAccountExists(row.accountId);
  if (row.version !== account.onlineVersion) {
    throw new HTTPException(409, { message: '仅当前线上版本可以回退，请先同步线上版本' });
  }
  const sandbox = isSandboxAccount(account);
  const sandboxTarget = sandbox ? input.appVersion || (await previousSandboxVersion(account, row.version)) : null;
  if (sandbox && (!sandboxTarget || sandboxTarget === row.version)) {
    throw new HTTPException(409, { message: '没有可回退的线上版本' });
  }
  try {
    if (!sandbox) {
      const actual = await getReleasedMiniProgramVersion(credential(account));
      if (actual !== row.version) {
        await db.transaction((tx) => setOnlineVersion(tx, account, actual));
        throw new HTTPException(409, { message: '微信线上版本已变化，已同步，请重新确认' });
      }
    }
    await wechatRollbackRelease(credential(account), input.appVersion || undefined);
  } catch (err) {
    if (err instanceof HTTPException) throw err;
    return mapWechatError(err);
  }
  const onlineVersion = await readOnlineAfterChange(account, sandboxTarget);
  const updated = await db.transaction(async (tx) => {
    const [saved] = await tx
      .update(miniprogramVersions)
      .set({ releaseStatus: 'rolled_back', grayPlan: null })
      .where(expectedVersion(row))
      .returning();
    await setOnlineVersion(tx, account, onlineVersion);
    return requireRow(saved, '版本状态已变化，请核对微信侧状态', 409);
  });
  return mapMiniprogramVersion(updated, onlineVersion);
}

// ─── 体验成员 ─────────────────────────────────────────────────────────────────

export async function ensureMiniprogramTesterExists(id: number): Promise<MiniprogramTesterRow> {
  return requireFirstRow(
    db
      .select()
      .from(miniprogramTesters)
      .where(and(eq(miniprogramTesters.id, id), tenantScope(miniprogramTesters)))
      .limit(1),
    '体验成员不存在',
  );
}

export async function listMiniprogramTesters(q: QueryOutputOf<typeof miniprogramTesterContract.list>) {
  await ensureMiniprogramAccountExists(q.accountId);
  const where = buildWhere(
    eq(miniprogramTesters.accountId, q.accountId),
    tenantScope(miniprogramTesters),
    keywordCondition(q.keyword, [miniprogramTesters.wechatId, miniprogramTesters.remark], 'ilike'),
  );
  return listRows({
    page: q.page,
    pageSize: q.pageSize,
    table: miniprogramTesters,
    where,
    orderBy: [desc(miniprogramTesters.id)],
    map: mapMiniprogramTester,
  });
}

export async function getMiniprogramTester(id: number) {
  return mapMiniprogramTester(await ensureMiniprogramTesterExists(id));
}

export async function bindMiniprogramTester(data: CreateMiniprogramTesterInput) {
  const account = await requireEnabledMiniprogramAccount(data.accountId);
  const [dup] = await db
    .select({ id: miniprogramTesters.id })
    .from(miniprogramTesters)
    .where(
      and(
        eq(miniprogramTesters.accountId, data.accountId),
        eq(miniprogramTesters.wechatId, data.wechatId),
        tenantScope(miniprogramTesters),
      ),
    )
    .limit(1);
  if (dup) throw new HTTPException(400, { message: '该体验成员已绑定' });
  try {
    await wechatBindTester(credential(account), data.wechatId);
  } catch (err) {
    return mapWechatError(err);
  }
  try {
    const [row] = await db
      .insert(miniprogramTesters)
      .values({
        accountId: data.accountId,
        wechatId: data.wechatId,
        remark: data.remark ?? null,
        tenantId: account.tenantId,
      })
      .returning();
    return mapMiniprogramTester(row);
  } catch (err) {
    rethrowPgUniqueViolation(err, '该体验成员已绑定');
  }
}

export async function unbindMiniprogramTester(id: number) {
  const row = await ensureMiniprogramTesterExists(id);
  const account = await ensureMiniprogramAccountExists(row.accountId);
  try {
    await wechatUnbindTester(credential(account), row.wechatId);
  } catch (err) {
    return mapWechatError(err);
  }
  await db.delete(miniprogramTesters).where(eq(miniprogramTesters.id, id));
  return null;
}
