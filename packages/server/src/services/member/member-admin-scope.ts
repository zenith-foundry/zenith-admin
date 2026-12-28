import { eq, inArray, isNull, type AnyColumn, type SQL } from 'drizzle-orm';
import { db } from '../../db';
import { members, type MemberRow } from '../../db/schema';
import type { DbExecutor } from '../../db/types';
import { currentUser, currentUserOrNull } from '../../lib/context';
import { getDataScopeCondition } from '../../lib/data-scope';
import { requireFirstRow } from '../../lib/db-assert';
import { tenantCondition } from '../../lib/tenant';
import { buildWhere } from '../../lib/where-helpers';
import type { JwtPayload } from '../../middleware/auth';

/**
 * 会员后台数据可见范围：租户隔离 + 管理员数据权限（归属列 members.created_by）。
 * 显式传入 permissions 时按该权限对应的角色数据范围计算；否则沿用当前操作权限。
 */
export async function memberAdminVisibilityForUser(
  user: JwtPayload,
  executor: DbExecutor = db,
  permissions?: readonly string[],
): Promise<SQL | undefined> {
  return buildWhere(
    tenantCondition(members, user),
    await getDataScopeCondition({
      currentUserId: user.userId,
      executor,
      ownerColumn: members.createdBy,
      ...(permissions ? { permissions } : {}),
    }),
  );
}

/** 后台接口上下文中的数据范围条件（当前请求必须已认证管理员）。 */
export async function memberAdminVisibility(executor: DbExecutor = db): Promise<SQL | undefined> {
  return memberAdminVisibilityForUser(currentUser(), executor);
}

/** 管理员与会员前台共用路径：会员上下文不附带管理员数据范围，由会员令牌自身约束。 */
export async function optionalMemberAdminVisibility(executor: DbExecutor = db): Promise<SQL | undefined> {
  const user = currentUserOrNull();
  return user ? memberAdminVisibilityForUser(user, executor) : undefined;
}

/** 将会员数据范围转换为按会员 ID 子查询过滤的 SQL 条件（后台列表/导出常用）。 */
export async function memberScopedIdCondition(column: AnyColumn, executor: DbExecutor = db): Promise<SQL | undefined> {
  const scope = await memberAdminVisibility(executor);
  return scope ? inArray(column, executor.select({ id: members.id }).from(members).where(scope)) : undefined;
}

/** 会员/管理员共用列表路径：仅在管理员上下文中附加会员数据范围。 */
export async function optionalMemberScopedIdCondition(
  column: AnyColumn,
  executor: DbExecutor = db,
): Promise<SQL | undefined> {
  const scope = await optionalMemberAdminVisibility(executor);
  return scope ? inArray(column, executor.select({ id: members.id }).from(members).where(scope)) : undefined;
}

/** 导出任务显式携带操作人时使用，避免依赖异步任务上下文中的当前用户。 */
export async function memberScopedIdConditionForUser(
  column: AnyColumn,
  user: JwtPayload,
  permissions: readonly string[],
  executor: DbExecutor = db,
): Promise<SQL | undefined> {
  const scope = await memberAdminVisibilityForUser(user, executor, permissions);
  return scope ? inArray(column, executor.select({ id: members.id }).from(members).where(scope)) : undefined;
}

/** 按当前管理员可见范围校验会员存在并返回行，不存在或越权统一返回 404。 */
export async function requireAdminMemberVisible(
  id: number,
  message = '会员不存在',
  executor: DbExecutor = db,
): Promise<MemberRow> {
  const user = currentUser();
  const scope = await getDataScopeCondition({
    currentUserId: user.userId,
    executor,
    ownerColumn: members.createdBy,
  });
  return requireFirstRow(
    executor
      .select()
      .from(members)
      .where(buildWhere(eq(members.id, id), isNull(members.deletedAt), tenantCondition(members, user), scope))
      .limit(1),
    message,
  );
}

/** 后台路径校验会员可见性；会员前台上下文（无管理员身份）直接跳过。 */
export async function assertOptionalAdminMemberVisible(
  memberId: number,
  message = '会员不存在',
  executor: DbExecutor = db,
): Promise<void> {
  if (!currentUserOrNull()) return;
  await requireAdminMemberVisible(memberId, message, executor);
}
