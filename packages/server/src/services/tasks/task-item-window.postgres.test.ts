import { afterAll, describe, expect, it } from 'vitest';
import { db, closeDb } from '../../db';
import { withSystemDbScope } from '../../db/scope';
import { asyncTaskItems, asyncTasks, users } from '../../db/schema';
import { runWithCurrentUser } from '../../lib/context';
import { listAsyncTaskItemWindow } from './async-tasks.service';
import { listAsyncTasks } from './public/queries';

const testUrl = process.env.TASK_WINDOW_TEST_DATABASE_URL;
const integration =
  testUrl && /^\/zenith_workflow_qa_[0-9]+$/.test(new URL(testUrl).pathname) ? describe : describe.skip;

integration('task previews on PostgreSQL', () => {
  afterAll(closeDb);

  it('paginates without exposing import journal data and applies the owner scope', async () => {
    await withSystemDbScope('task-item-window-qa', async () => {
      const [owner, outsider] = await db
        .insert(users)
        .values(
          ['owner', 'outsider'].map((name) => ({
            username: `task-window-${name}-${process.pid}`,
            nickname: name,
            password: 'unused-test-fixture',
          })),
        )
        .returning({ id: users.id });
      const title = `Task window ${process.pid}`;
      const [{ id }] = await db
        .insert(asyncTasks)
        .values({
          title,
          taskType: 'data-import',
          payload: { entity: 'member.members' },
          retryDelayMs: 5000,
          createdBy: owner.id,
        })
        .returning({ id: asyncTasks.id });
      await db.insert(asyncTaskItems).values(
        Array.from({ length: 53 }, (_, index) => ({
          taskId: id,
          itemKey: `row-${index + 1}`,
          status: 'success' as const,
          data: { journal: 'private' },
        })),
      );
      const asUser = <T>(userId: number, fn: () => Promise<T>) =>
        runWithCurrentUser({ userId, roles: [], username: String(userId), tenantId: null }, fn);
      await asUser(owner.id, async () => {
        const first = await listAsyncTaskItemWindow(id, {});
        expect(first.list).toHaveLength(50);
        expect(first.list.every((row) => row.data === null)).toBe(true);
        const next = await listAsyncTaskItemWindow(id, { beforeId: first.nextBeforeId ?? undefined });
        expect(next.list.map(({ itemKey }) => itemKey)).toEqual(['row-3', 'row-2', 'row-1']);
        expect(next.nextBeforeId).toBeNull();
        const tasks = await listAsyncTasks({ page: 1, pageSize: 5, keyword: title });
        expect(tasks.list[0]).toMatchObject({ id, importEntity: 'member.members' });
        expect(tasks.list[0]).not.toHaveProperty('payload');
        expect(tasks.list[0]).not.toHaveProperty('result');
      });
      await expect(asUser(outsider.id, () => listAsyncTaskItemWindow(id, {}))).rejects.toMatchObject({ status: 404 });
    });
  });
});
