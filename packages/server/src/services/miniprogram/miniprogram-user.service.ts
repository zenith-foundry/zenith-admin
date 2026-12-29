import { listOrderBy } from '../../lib/list-order';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { db } from '../../db';
import { members, miniprogramUsers } from '../../db/schema';
import type { MiniprogramUserRow } from '../../db/schema';
import { requireFirstRow, requireRow } from '../../lib/db-assert';
import { listRows } from '../../lib/list-query';
import { buildWhere, keywordCondition, dateRangeConditions } from '../../lib/where-helpers';
import { exactTenantCondition, tenantScope } from '../../lib/tenant';
import { isSandboxAccount } from '../../lib/wechat/sandbox';
import { pickEntity } from '../../lib/entity-map';
import { registerRevealSource } from '../../lib/data-mask/reveal';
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
    orderBy: listOrderBy(q.sortBy ? miniprogramUsers[q.sortBy] : undefined, q.sortOrder, [miniprogramUsers.id]),
    map: mapMiniprogramUser,
  });
}

export async function getMiniprogramUser(id: number) {
  return mapMiniprogramUser(await ensureMiniprogramUserExists(id));
}

registerRevealSource('MiniprogramUser', getMiniprogramUser);

export async function updateMiniprogramUser(id: number, data: UpdateMiniprogramUserInput) {
  const existing = await ensureMiniprogramUserExists(id);
  if (data.status === undefined && data.remark === undefined) return mapMiniprogramUser(existing);
  const [updated] = await db
    .update(miniprogramUsers)
    .set({
      ...data,
      ...(data.status === 'blacklisted'
        ? {
            sessionVersion: sql`${miniprogramUsers.sessionVersion} + case when ${miniprogramUsers.status} = 'blacklisted' then 0 else 1 end`,
          }
        : {}),
    })
    .where(and(eq(miniprogramUsers.id, id), tenantScope(miniprogramUsers)))
    .returning();
  return mapMiniprogramUser(requireRow(updated, '小程序用户不存在'));
}

export async function bindMiniprogramUserMember(id: number, data: BindMiniprogramUserMemberInput) {
  const user = await ensureMiniprogramUserExists(id);
  const account = await ensureMiniprogramAccountExists(user.accountId);
  if (account.tenantId !== user.tenantId) throw new HTTPException(409, { message: '小程序用户租户与账号不一致' });
  const [member] = await db
    .select({ id: members.id, registerSource: members.registerSource })
    .from(members)
    .where(
      and(
        eq(members.id, data.memberId),
        isNull(members.deletedAt),
        exactTenantCondition(members.tenantId, user.tenantId),
      ),
    )
    .limit(1);
  requireRow(member, '会员不存在');
  assertMiniprogramMemberMode(isSandboxAccount(account), member.registerSource);
  const [updated] = await db
    .update(miniprogramUsers)
    .set({
      memberId: data.memberId,
      sessionVersion: sql`${miniprogramUsers.sessionVersion} + case when ${miniprogramUsers.memberId} is distinct from ${data.memberId} then 1 else 0 end`,
    })
    .where(and(eq(miniprogramUsers.id, id), tenantScope(miniprogramUsers)))
    .returning();
  if (!updated) throw new HTTPException(404, { message: '小程序用户不存在' });
  return mapMiniprogramUser(updated);
}

export const MINIPROGRAM_SANDBOX_MEMBER_SOURCE = 'wechat_miniprogram_demo';

export function assertMiniprogramMemberMode(sandbox: boolean, source: string | null): void {
  if (sandbox !== (source === MINIPROGRAM_SANDBOX_MEMBER_SOURCE)) {
    throw new HTTPException(403, { message: '演示小程序与正式会员必须隔离' });
  }
}
