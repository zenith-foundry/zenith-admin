import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';

const mocks = vi.hoisted(() => ({
  dataScope: vi.fn(),
  whereConditions: [] as SQL[],
  executeQueries: [] as SQL[],
}));

vi.mock('../../db', () => {
  function createQuery() {
    const query: Record<string, unknown> = {};
    for (const method of ['from', 'leftJoin', 'innerJoin', 'groupBy', 'orderBy', 'limit']) {
      query[method] = () => query;
    }
    query.where = (condition: SQL | undefined) => {
      if (condition) mocks.whereConditions.push(condition);
      return query;
    };
    query.then = (resolve: (value: unknown[]) => unknown) => resolve([]);
    return query;
  }
  return {
    db: {
      $count: vi.fn(async (_table: unknown, condition: SQL | undefined) => {
        if (condition) mocks.whereConditions.push(condition);
        return 0;
      }),
      execute: vi.fn(async (query: SQL) => {
        mocks.executeQueries.push(query);
        return mocks.executeQueries.length % 2 === 1
          ? [{ eligible: 0, activated: 0, checkedIn: 0, exchanged: 0 }]
          : [{ retained: false, reminded: 0, redeemed: 0 }];
      }),
      select: vi.fn(() => createQuery()),
    },
  };
});

vi.mock('../../lib/context', () => ({
  currentUserOrNull: () => ({ userId: 77, username: 'stats-user', roles: [], tenantId: null }),
}));

vi.mock('../../lib/data-scope', () => ({
  getDataScopeCondition: mocks.dataScope,
}));

import { getMemberCharts, getMemberStats } from './member-stats.service';

beforeEach(() => {
  mocks.dataScope.mockReset();
  mocks.whereConditions.length = 0;
  mocks.executeQueries.length = 0;
  mocks.dataScope.mockImplementation(async () => sql.raw('"members"."created_by" = 77'));
});

describe('会员统计管理员数据范围', () => {
  it('overview 与 charts 的所有聚合查询都应用 member:dashboard:view 数据范围', async () => {
    await getMemberStats();
    const overviewQueries = [...mocks.whereConditions, ...mocks.executeQueries];
    expect(overviewQueries.length).toBeGreaterThanOrEqual(10);

    await getMemberCharts();
    const allQueries = [...overviewQueries, ...mocks.whereConditions, ...mocks.executeQueries];

    expect(mocks.dataScope).toHaveBeenCalled();
    for (const call of mocks.dataScope.mock.calls) {
      expect(call[0]).toMatchObject({
        currentUserId: 77,
        permissions: ['member:dashboard:view'],
      });
    }

    const dialect = new PgDialect({ casing: 'snake_case' });
    for (const query of allQueries) {
      expect(dialect.sqlToQuery(query).sql).toContain('"members"."created_by"');
    }
  });
});
