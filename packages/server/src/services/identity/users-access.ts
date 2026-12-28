import type { SQL } from 'drizzle-orm';
import { users as usersTable } from '../../db/schema';
import { currentUser } from '../../lib/context';
import { getDataScopeCondition } from '../../lib/data-scope';
import { tenantCondition } from '../../lib/tenant';
import { buildWhere } from '../../lib/where-helpers';

/** 构造「当前操作者可管理的用户」过滤条件；返回 undefined 表示不限制（全量权限）。 */
export async function manageableUsersCondition(): Promise<SQL | undefined> {
  const user = currentUser();
  const tc = tenantCondition(usersTable, user);
  const scope = await getDataScopeCondition({
    currentUserId: user.userId,
    deptColumn: usersTable.departmentId,
    ownerColumn: usersTable.id,
  });
  return buildWhere(tc, scope);
}
