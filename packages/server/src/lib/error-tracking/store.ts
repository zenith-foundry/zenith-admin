import { eq, inArray, sql } from 'drizzle-orm';
import { db } from '../../db';
import type { DbExecutor } from '../../db/types';
import { errorEvents, errorGroupIdentities, errorGroups } from '../../db/schema';
import type { ErrorEventInput, ErrorGroupBump, RecordedError } from './types';

const IDENTITY_MAX = 80;

/**
 * 分组 upsert：新建时取 insertInput 的归属字段与 firstSeenAt，冲突时按 conflictInput 刷新
 * 消息 / 版本 / 最近时间并累加 countDelta。单条路径两者同为同一事件；批量路径同指纹多条
 * 事件只 upsert 一次（insertInput=首条、conflictInput=末条、countDelta=条数），终态与逐条顺序写入一致。
 */
async function upsertErrorGroup(
  tx: DbExecutor,
  insertInput: ErrorEventInput,
  conflictInput: ErrorEventInput,
  countDelta: number,
) {
  const [group] = await tx
    .insert(errorGroups)
    .values({
      tenantId: insertInput.tenantId,
      fingerprint: insertInput.fingerprint,
      source: insertInput.source,
      errorType: insertInput.errorType,
      level: insertInput.level,
      message: conflictInput.message,
      release: conflictInput.release,
      environment: insertInput.environment,
      count: countDelta,
      firstSeenAt: insertInput.occurredAt,
      lastSeenAt: conflictInput.occurredAt,
    })
    .onConflictDoUpdate({
      target: errorGroups.fingerprint,
      set: {
        count: sql`${errorGroups.count} + ${countDelta}`,
        lastSeenAt: conflictInput.occurredAt,
        message: conflictInput.message,
        release: conflictInput.release ?? sql`${errorGroups.release}`,
        status: sql`CASE WHEN ${errorGroups.status} = 'resolved' THEN 'unresolved'::error_status ELSE ${errorGroups.status} END`,
        resolvedAt: sql`CASE WHEN ${errorGroups.status} = 'resolved' THEN NULL ELSE ${errorGroups.resolvedAt} END`,
      },
    })
    .returning({ id: errorGroups.id, count: errorGroups.count });
  return group;
}

/**
 * 在给定事务内写入一条错误事件：分组 upsert（次数 +1、最近发生、消息 / 版本刷新、已解决 → 重新打开）→
 * 事件行 → 影响面身份去重（首次出现 +1）。前端上报与服务端采集共用这一段，写入顺序即对账口径。
 */
export async function recordErrorEventWithin(tx: DbExecutor, input: ErrorEventInput): Promise<RecordedError> {
  const now = input.occurredAt;
  const group = await upsertErrorGroup(tx, input, input, 1);

  await tx.insert(errorEvents).values({
    ...input.event,
    tenantId: input.tenantId,
    groupId: group.id,
    fingerprint: input.fingerprint,
    errorType: input.errorType,
    level: input.level,
    message: input.message,
    release: input.release,
    source: input.source,
    appId: input.appId,
    environment: input.environment,
    createdAt: now,
  });

  // 影响用户数 O(1) 增量维护：身份首次出现在该分组时 +1（替代 COUNT(DISTINCT) 懒回写）
  if (input.identity) {
    const inserted = await tx
      .insert(errorGroupIdentities)
      .values({ groupId: group.id, identity: input.identity.slice(0, IDENTITY_MAX) })
      .onConflictDoNothing()
      .returning({ groupId: errorGroupIdentities.groupId });
    if (inserted.length > 0) {
      await tx
        .update(errorGroups)
        .set({ affectedUsers: sql`${errorGroups.affectedUsers} + 1` })
        .where(eq(errorGroups.id, group.id));
    }
  }
  return { groupId: group.id, isNewGroup: group.count === 1, count: group.count };
}

/** 单条写入（自带事务） */
export function recordErrorEvent(input: ErrorEventInput): Promise<RecordedError> {
  return db.transaction((tx) => recordErrorEventWithin(tx, input));
}

/**
 * 一批事件在同一事务内写入（服务端采集的 flush 批）。
 * 同指纹分组只 upsert 一次（计数按条数累加、消息/版本/最近时间取末条），
 * 事件行多行批量插入，身份按 (groupId, identity) 去重后一次插入并按分组累加 affectedUsers；
 * 每条事件的 RecordedError 按其在同指纹组内的序号还原逐条写入时的 count 口径。
 */
export function recordErrorEventBatch(inputs: readonly ErrorEventInput[]): Promise<RecordedError[]> {
  if (inputs.length === 0) return Promise.resolve([]);
  return db.transaction(async (tx) => {
    const indexesByFingerprint = new Map<string, number[]>();
    inputs.forEach((input, index) => {
      const list = indexesByFingerprint.get(input.fingerprint) ?? [];
      list.push(index);
      indexesByFingerprint.set(input.fingerprint, list);
    });

    const results = new Array<RecordedError>(inputs.length);
    const groupIdByFingerprint = new Map<string, number>();
    for (const [fingerprint, indexes] of indexesByFingerprint) {
      const group = await upsertErrorGroup(tx, inputs[indexes[0]], inputs[indexes.at(-1)!], indexes.length);
      groupIdByFingerprint.set(fingerprint, group.id);
      const baseCount = group.count - indexes.length;
      indexes.forEach((index, offset) => {
        const count = baseCount + offset + 1;
        results[index] = { groupId: group.id, isNewGroup: count === 1, count };
      });
    }

    await tx.insert(errorEvents).values(
      inputs.map((input) => ({
        ...input.event,
        tenantId: input.tenantId,
        groupId: groupIdByFingerprint.get(input.fingerprint)!,
        fingerprint: input.fingerprint,
        errorType: input.errorType,
        level: input.level,
        message: input.message,
        release: input.release,
        source: input.source,
        appId: input.appId,
        environment: input.environment,
        createdAt: input.occurredAt,
      })),
    );

    const identityPairs: { groupId: number; identity: string }[] = [];
    const seenIdentities = new Set<string>();
    for (const input of inputs) {
      if (!input.identity) continue;
      const groupId = groupIdByFingerprint.get(input.fingerprint)!;
      const identity = input.identity.slice(0, IDENTITY_MAX);
      const key = `${groupId}:${identity}`;
      if (seenIdentities.has(key)) continue;
      seenIdentities.add(key);
      identityPairs.push({ groupId, identity });
    }
    if (identityPairs.length > 0) {
      const inserted = await tx
        .insert(errorGroupIdentities)
        .values(identityPairs)
        .onConflictDoNothing()
        .returning({ groupId: errorGroupIdentities.groupId });
      const addedByGroup = new Map<number, number>();
      for (const row of inserted) addedByGroup.set(row.groupId, (addedByGroup.get(row.groupId) ?? 0) + 1);
      for (const [groupId, added] of addedByGroup) {
        await tx
          .update(errorGroups)
          .set({ affectedUsers: sql`${errorGroups.affectedUsers} + ${added}` })
          .where(eq(errorGroups.id, groupId));
      }
    }
    return results;
  });
}

/**
 * 只累加分组次数（风暴限流：事件详情不再保存，但发生次数与最近时间必须准确）。
 * 分组不存在时静默跳过——能进入限流说明该指纹在本分钟内已有事件落库。
 */
export async function bumpErrorGroupCounts(bumps: readonly ErrorGroupBump[]): Promise<void> {
  if (bumps.length === 0) return;
  const byFingerprint = new Map<string, ErrorGroupBump>();
  for (const bump of bumps) {
    const prev = byFingerprint.get(bump.fingerprint);
    byFingerprint.set(
      bump.fingerprint,
      prev
        ? {
            fingerprint: bump.fingerprint,
            count: prev.count + bump.count,
            lastSeenAt: bump.lastSeenAt > prev.lastSeenAt ? bump.lastSeenAt : prev.lastSeenAt,
          }
        : bump,
    );
  }
  const merged = [...byFingerprint.values()];
  // 单条 UPDATE ... CASE 按指纹分别累加（postgres-js 不接受 Date 参数，时间以 ISO 字符串 + ::timestamptz 传入）
  await db
    .update(errorGroups)
    .set({
      count: sql`CASE ${errorGroups.fingerprint} ${sql.join(
        merged.map((bump) => sql`WHEN ${bump.fingerprint} THEN ${errorGroups.count} + ${bump.count}`),
        sql` `,
      )} END`,
      lastSeenAt: sql`CASE ${errorGroups.fingerprint} ${sql.join(
        merged.map(
          (bump) =>
            sql`WHEN ${bump.fingerprint} THEN GREATEST(${errorGroups.lastSeenAt}, ${bump.lastSeenAt.toISOString()}::timestamptz)`,
        ),
        sql` `,
      )} END`,
    })
    .where(
      inArray(
        errorGroups.fingerprint,
        merged.map((bump) => bump.fingerprint),
      ),
    );
}
