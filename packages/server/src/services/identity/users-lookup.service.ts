import { eq } from 'drizzle-orm';
import { db } from '../../db';
import { departments, users } from '../../db/schema';
import { manageableUsersCondition } from './users-access';

/** 轻量用户下拉投影：与分页列表同一口径（租户隔离 + 数据范围），只返回选择器所需字段。 */
export async function listAllUsers() {
  const cond = await manageableUsersCondition();
  const rows = await db
    .select({
      id: users.id,
      username: users.username,
      nickname: users.nickname,
      avatar: users.avatar,
      departmentId: users.departmentId,
      departmentName: departments.name,
    })
    .from(users)
    .leftJoin(departments, eq(users.departmentId, departments.id))
    .where(cond)
    .orderBy(users.id);
  return rows.map((row) => ({
    id: row.id,
    username: row.username,
    nickname: row.nickname,
    avatar: row.avatar ?? undefined,
    departmentId: row.departmentId,
    departmentName: row.departmentName ?? null,
  }));
}
