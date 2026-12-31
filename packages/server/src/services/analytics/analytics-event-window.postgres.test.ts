import { afterAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { db, closeDb } from '../../db';
import { userEvents } from '../../db/schema';
import { withSystemDbScope } from '../../db/scope';
import { listAnalyticsEvents } from './perf-events';

const testUrl = process.env.ANALYTICS_WINDOW_TEST_DATABASE_URL;
const integration =
  testUrl && /^\/zenith_workflow_qa_[0-9]+$/.test(new URL(testUrl).pathname) ? describe : describe.skip;

integration('analytics keyset pages on PostgreSQL', () => {
  afterAll(closeDb);

  it('paginates same-millisecond timestamps and puts null durations last', async () => {
    await withSystemDbScope('event-seek-qa', async () => {
      const eventName = `event-seek-${process.pid}`;
      const path = '/event-seek';
      const rows = await db
        .insert(userEvents)
        .values(
          [100, 100, 20, null].map((durationMs, index) => ({
            eventName,
            pagePath: path,
            eventType: 'page_view' as const,
            username: 'Exact',
            durationMs,
            createdAt: sql`date_trunc('second', now()) + ${index} * interval '1 microsecond'`,
          })),
        )
        .returning({ id: userEvents.id });
      const query = { pageSize: 2, eventName, pagePath: path, username: 'Exact' } as const;
      const newest = await listAnalyticsEvents(query);
      expect(newest.list.map(({ id }) => id)).toEqual([rows[3].id, rows[2].id]);
      expect(newest).not.toHaveProperty('total');
      const older = await listAnalyticsEvents({ ...query, cursor: newest.nextCursor ?? undefined, includeTotal: true });
      expect(older.list.map(({ id }) => id)).toEqual([rows[1].id, rows[0].id]);
      expect(older.nextCursor).toBeNull();
      expect(older.total).toBe(4);
      const byDuration = { ...query, sortBy: 'durationMs', sortOrder: 'asc' } as const;
      const fast = await listAnalyticsEvents(byDuration);
      const rest = await listAnalyticsEvents({ ...byDuration, cursor: fast.nextCursor ?? undefined });
      expect([...fast.list, ...rest.list].map(({ id }) => id)).toEqual([
        rows[2].id,
        rows[0].id,
        rows[1].id,
        rows[3].id,
      ]);
    });
  });
});
