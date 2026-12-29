import { listOrderBy } from '../../lib/list-order';
import { and, desc, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { HTTPException } from 'hono/http-exception';
import { db } from '../../db';
import { miniprogramTesters, miniprogramVersions } from '../../db/schema';
import type { MiniprogramTesterRow, MiniprogramVersionRow } from '../../db/schema';
import { requireFirstRow, requireRow } from '../../lib/db-assert';
import { config } from '../../config';
import redis from '../../lib/redis';
import logger from '../../lib/logger';
import { listRows } from '../../lib/list-query';
import { buildWhere, keywordCondition, dateRangeConditions } from '../../lib/where-helpers';
import { tenantScope } from '../../lib/tenant';
import { pickEntity } from '../../lib/entity-map';
import { rethrowPgUniqueViolation } from '../../lib/db-errors';
import {
  bindTester as wechatBindTester,
  cancelAudit as wechatCancelAudit,
  getAuditStatus as wechatGetAuditStatus,
  grayRelease as wechatGrayRelease,
  releaseCode as wechatReleaseCode,
  revertGrayRelease as wechatRevertGrayRelease,
  rollbackRelease as wechatRollbackRelease,
  submitAudit as wechatSubmitAudit,
  unbindTester as wechatUnbindTester,
} from '../../lib/wechat';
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
import { ensureMiniprogramAccountExists } from './miniprogram-account.service';

export function mapMiniprogramVersion(row: MiniprogramVersionRow) {
  return pickEntity(miniprogramVersionSchema, row, { grayPlan: row.grayPlan ?? null });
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

function expectedVersion(row: MiniprogramVersionRow) {
  return and(
    eq(miniprogramVersions.id, row.id),
    eq(miniprogramVersions.auditStatus, row.auditStatus),
    eq(miniprogramVersions.releaseStatus, row.releaseStatus),
    tenantScope(miniprogramVersions),
  );
}

export async function listMiniprogramVersions(q: QueryOutputOf<typeof miniprogramVersionContract.list>) {
  await ensureMiniprogramAccountExists(q.accountId);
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
    map: mapMiniprogramVersion,
  });
}

export async function getMiniprogramVersion(id: number) {
  return mapMiniprogramVersion(await ensureMiniprogramVersionExists(id));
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
  const account = await ensureMiniprogramAccountExists(row.accountId);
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
  const account = await ensureMiniprogramAccountExists(row.accountId);
  try {
    await wechatReleaseCode(credential(account));
  } catch (err) {
    return mapWechatError(err);
  }
  const [updated] = await db
    .update(miniprogramVersions)
    .set({ releaseStatus: 'released', grayPlan: null, releasedAt: new Date() })
    .where(expectedVersion(row))
    .returning();
  return mapMiniprogramVersion(requireRow(updated, '版本状态已变化，请核对微信侧状态', 409));
}

export async function grayReleaseMiniprogramVersion(id: number, input: GrayReleaseMiniprogramVersionInput) {
  const row = await ensureMiniprogramVersionExists(id);
  if (row.auditStatus !== 'pass') throw new HTTPException(400, { message: '版本需审核通过后才能灰度发布' });
  if (row.releaseStatus === 'released') throw new HTTPException(400, { message: '该版本已全量发布' });
  const account = await ensureMiniprogramAccountExists(row.accountId);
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
  if (row.releaseStatus !== 'released') throw new HTTPException(400, { message: '仅已发布版本支持回退' });
  const account = await ensureMiniprogramAccountExists(row.accountId);
  try {
    await wechatRollbackRelease(credential(account), input.appVersion || undefined);
  } catch (err) {
    return mapWechatError(err);
  }
  const [updated] = await db
    .update(miniprogramVersions)
    .set({ releaseStatus: 'rolled_back', grayPlan: null, releasedAt: new Date() })
    .where(expectedVersion(row))
    .returning();
  return mapMiniprogramVersion(requireRow(updated, '版本状态已变化，请核对微信侧状态', 409));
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
  const account = await ensureMiniprogramAccountExists(data.accountId);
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
