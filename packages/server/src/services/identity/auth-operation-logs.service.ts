import type { QueryOutputOf } from '@zenith/shared/core';
import type { authContract } from '@zenith/shared/identity';
import { and, desc, eq, gte, isNotNull, isNull, lte } from 'drizzle-orm';
import { db } from '../../db';
import { operationLogs, operationLogListColumns } from '../../db/schema';
import { currentUser } from '../../lib/context';
import { requireRow } from '../../lib/db-assert';
import { formatDateTime } from '../../lib/datetime';
import { buildListResult } from '../../lib/list-query';
import { buildWhere, dateRangeConditions, keywordCondition, withPagination } from '../../lib/where-helpers';

export async function listMyOperationLogs(query: QueryOutputOf<typeof authContract.myOperationLogs>) {
  const userId = currentUser().userId;
  const { page, pageSize, module, description, method, path, ip, status, content, impersonated, startTime, endTime } =
    query;
  const where = buildWhere(
    eq(operationLogs.userId, userId),
    keywordCondition(module, [operationLogs.module]),
    keywordCondition(description, [operationLogs.description]),
    method ? eq(operationLogs.method, method) : undefined,
    keywordCondition(path, [operationLogs.path]),
    keywordCondition(ip, [operationLogs.ip]),
    keywordCondition(content, [operationLogs.beforeData, operationLogs.afterData, operationLogs.requestBody], 'ilike'),
    status === 'success' ? and(gte(operationLogs.responseCode, 200), lte(operationLogs.responseCode, 399)) : undefined,
    status === 'fail' ? gte(operationLogs.responseCode, 400) : undefined,
    impersonated === true ? isNotNull(operationLogs.impersonatorId) : undefined,
    impersonated === false ? isNull(operationLogs.impersonatorId) : undefined,
    ...dateRangeConditions(operationLogs.createdAt, startTime, endTime),
  );
  return buildListResult({
    page,
    pageSize,
    count: () => db.$count(operationLogs, where),
    rows: () =>
      withPagination(
        db
          .select(operationLogListColumns)
          .from(operationLogs)
          .where(where)
          .orderBy(desc(operationLogs.createdAt), desc(operationLogs.id))
          .$dynamic(),
        page,
        pageSize,
      ),
    map: (r) => ({ ...r, createdAt: formatDateTime(r.createdAt) }),
  });
}

export async function getMyOperationLog(id: number) {
  const [row] = await db
    .select()
    .from(operationLogs)
    .where(and(eq(operationLogs.id, id), eq(operationLogs.userId, currentUser().userId)))
    .limit(1);
  const log = requireRow(row, '操作日志不存在');
  return { ...log, createdAt: formatDateTime(log.createdAt) };
}
