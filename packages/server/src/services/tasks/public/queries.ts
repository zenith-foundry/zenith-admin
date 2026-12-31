import type { QueryOutputOf } from '@zenith/shared/core';
import type { asyncTaskContract } from '@zenith/shared/tasks';
import { asc, desc, eq, getTableColumns, inArray, sql, type SQL } from 'drizzle-orm';
import { db } from '../../../db';
import { asyncTasks, users } from '../../../db/schema';
import { buildListResult, emptyListResult } from '../../../lib/list-query';
import { asyncTaskSummaryColumns, mapAsyncTaskSummary } from '../../../lib/task-center/map';
import { asyncTaskStatusCondition } from '../../../lib/task-center/status-filter';
import { buildWhere, dateRangeConditions, keywordCondition, withPagination } from '../../../lib/where-helpers';
import { asyncTaskScopedWhere } from './access';

type AsyncTaskListFilter = Omit<QueryOutputOf<typeof asyncTaskContract.list>, 'page' | 'pageSize'>;

export const asyncTaskWithCreator = {
  ...getTableColumns(asyncTasks),
  createdByUser: { nickname: users.nickname, username: users.username },
};

function buildAsyncTaskWhere(query: AsyncTaskListFilter, scope: SQL, creator?: SQL): SQL | undefined {
  return buildWhere(
    query.taskType ? eq(asyncTasks.taskType, query.taskType) : undefined,
    query.taskTypes ? inArray(asyncTasks.taskType, query.taskTypes) : undefined,
    asyncTaskStatusCondition(query.status),
    keywordCondition(query.keyword, [asyncTasks.title, asyncTasks.taskType], 'ilike'),
    keywordCondition(
      query.content,
      [
        sql`(${asyncTasks.payload} - 'configurationCapture' - 'configurationCaptures')::text`,
        sql`${asyncTasks.result}::text`,
      ],
      'ilike',
    ),
    ...dateRangeConditions(asyncTasks.createdAt, query.startTime, query.endTime),
    scope,
    creator,
  );
}

/** 提交人筛选：先按用户名/昵称匹配用户，再按 createdBy 过滤；无匹配返回 null（调用方直接返回空列表） */
async function creatorCondition(createdBy: string): Promise<SQL | null> {
  const matched = await db
    .select({ id: users.id })
    .from(users)
    .where(keywordCondition(createdBy, [users.username, users.nickname], 'ilike'))
    .limit(500);
  if (matched.length === 0) return null;
  return inArray(
    asyncTasks.createdBy,
    matched.map((row) => row.id),
  );
}

async function queryTasks(
  where: SQL | undefined,
  page: number,
  pageSize: number,
  sort?: Pick<AsyncTaskListFilter, 'sortBy' | 'sortOrder'>,
) {
  const direction = sort?.sortOrder === 'asc' ? asc : desc;
  const orderBy = sort?.sortBy
    ? [sql`${direction(asyncTasks[sort.sortBy])} nulls last`, desc(asyncTasks.id)]
    : [desc(asyncTasks.id)];
  return buildListResult({
    page,
    pageSize,
    count: () => db.$count(asyncTasks, where),
    rows: () =>
      withPagination(
        db
          .select({
            ...asyncTaskSummaryColumns,
            importEntity: asyncTasks.importEntity,
            createdByUser: asyncTaskWithCreator.createdByUser,
          })
          .from(asyncTasks)
          .leftJoin(users, eq(users.id, asyncTasks.createdBy))
          .where(where)
          .orderBy(...orderBy)
          .$dynamic(),
        page,
        pageSize,
      ),
    map: mapAsyncTaskSummary,
  });
}

/** 任务中心列表与计数使用同一访问范围。 */
export async function listAsyncTasks(query: QueryOutputOf<typeof asyncTaskContract.list>) {
  const { page, pageSize } = query;
  let extra: SQL | undefined;
  if (query.createdBy) {
    const cond = await creatorCondition(query.createdBy);
    if (!cond) return emptyListResult(page, pageSize);
    extra = cond;
  }
  return queryTasks(buildAsyncTaskWhere(query, await asyncTaskScopedWhere(), extra), page, pageSize, {
    sortBy: query.sortBy,
    sortOrder: query.sortOrder,
  });
}

/** 顶部统一搜索使用：只取前 limit 条摘要，不执行 count 与完整任务映射。 */
export async function searchAsyncTasksForPalette(keyword: string, limit: number) {
  const where = buildAsyncTaskWhere({ keyword }, await asyncTaskScopedWhere('read'));
  const rows = await db
    .select({
      id: asyncTasks.id,
      title: asyncTasks.title,
      taskType: asyncTasks.taskType,
      status: asyncTasks.status,
      creatorNickname: users.nickname,
      creatorUsername: users.username,
    })
    .from(asyncTasks)
    .leftJoin(users, eq(users.id, asyncTasks.createdBy))
    .where(where)
    .orderBy(desc(asyncTasks.id))
    .limit(limit);
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    taskType: row.taskType,
    status: row.status,
    createdByName: row.creatorNickname || row.creatorUsername || null,
  }));
}

/** 当前用户自己的任务列表（业务页面进度展示） */
export async function listMyAsyncTasks(query: QueryOutputOf<typeof asyncTaskContract.mine>) {
  const { page, pageSize } = query;
  const where = buildAsyncTaskWhere(query, await asyncTaskScopedWhere('own'));
  return buildListResult({
    page,
    pageSize,
    count: () => db.$count(asyncTasks, where),
    rows: () =>
      withPagination(
        db
          .select({
            ...asyncTaskSummaryColumns,
            importEntity: asyncTasks.importEntity,
            createdByUser: asyncTaskWithCreator.createdByUser,
          })
          .from(asyncTasks)
          .leftJoin(users, eq(users.id, asyncTasks.createdBy))
          .where(where)
          .orderBy(desc(asyncTasks.id))
          .$dynamic(),
        page,
        pageSize,
      ),
    map: mapAsyncTaskSummary,
  });
}
