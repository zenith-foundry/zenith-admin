import { and, eq } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { db } from '../../db';
import { members, miniprogramUsers } from '../../db/schema';
import type { MiniprogramUserRow } from '../../db/schema';
import { requireFirstRow, requireRow } from '../../lib/db-assert';
import { listRows } from '../../lib/list-query';
import { buildWhere, keywordCondition, dateRangeConditions } from '../../lib/where-helpers';
import { tenantScope } from '../../lib/tenant';
import { pickEntity } from '../../lib/entity-map';
import type { QueryOutputOf } from '@zenith/shared/core';
import {
  miniprogramUserSchema,
  type BindMiniprogramUserMemberInput,
  type UpdateMiniprogramUserInput,
  type miniprogramUserContract,
} from '@zenith/shared/miniprogram';
import { ensureMiniprogramAccountExists } from './miniprogram-account.service';

export function mapMiniprogramUser(row: MiniprogramUserRow) {
  return pickEntity(miniprogramUserSchema, row);
}

export async function ensureMiniprogramUserExists(id: number): Promise<MiniprogramUserRow> {
  return requireFirstRow(
    db
      .select()
      .from(miniprogramUsers)
      .where(and(eq(miniprogramUsers.id, id), tenantScope(miniprogramUsers)))
      .limit(1),
    '小程序用户不存在',
  );
}

export async function listMiniprogramUsers(q: QueryOutputOf<typeof miniprogramUserContract.list>) {
  await ensureMiniprogramAccountExists(q.accountId);
  const where = buildWhere(
    eq(miniprogramUsers.accountId, q.accountId),
    tenantScope(miniprogramUsers),
    keywordCondition(q.keyword, [miniprogramUsers.openid, miniprogramUsers.nickname, miniprogramUsers.phone], 'ilike'),
    q.status ? eq(miniprogramUsers.status, q.status) : undefined,
    ...dateRangeConditions(miniprogramUsers.createdAt, q.startTime, q.endTime),
  );
  return listRows({
    page: q.page,
    pageSize: q.pageSize,
    table: miniprogramUsers,
    where,
    orderBy: [miniprogramUsers.id],
    map: mapMiniprogramUser,
  });
}

export async function getMiniprogramUser(id: number) {
  return mapMiniprogramUser(await ensureMiniprogramUserExists(id));
}

export async function updateMiniprogramUser(id: number, data: UpdateMiniprogramUserInput) {
  const existing = await ensureMiniprogramUserExists(id);
  const patch: Partial<typeof miniprogramUsers.$inferInsert> = {};
  if (data.status !== undefined) patch.status = data.status;
  if (data.remark !== undefined) patch.remark = data.remark;
  if (Object.keys(patch).length === 0) return mapMiniprogramUser(existing);
  const [updated] = await db
    .update(miniprogramUsers)
    .set(patch)
    .where(and(eq(miniprogramUsers.id, id), tenantScope(miniprogramUsers)))
    .returning();
  return mapMiniprogramUser(requireRow(updated, '小程序用户不存在'));
}

export async function bindMiniprogramUserMember(id: number, data: BindMiniprogramUserMemberInput) {
  await ensureMiniprogramUserExists(id);
  const [member] = await db
    .select({ id: members.id })
    .from(members)
    .where(and(eq(members.id, data.memberId), tenantScope(members)))
    .limit(1);
  requireRow(member, '会员不存在');
  const [updated] = await db
    .update(miniprogramUsers)
    .set({ memberId: data.memberId })
    .where(and(eq(miniprogramUsers.id, id), tenantScope(miniprogramUsers)))
    .returning();
  if (!updated) throw new HTTPException(404, { message: '小程序用户不存在' });
  return mapMiniprogramUser(updated);
}
