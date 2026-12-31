import { inArray, type SQL } from 'drizzle-orm';
import { asyncTasks, asyncTaskSubjects, type AsyncTaskRow } from '../../db/schema';
import { recordDomainEventViaPort as recordDomainEvent } from '../ports/domain-event-port';
import { commitTaskStateTransaction, settleTaskState } from './settlement';

const TERMINAL_EVENTS = {
  success: 'tasks.async-task.succeeded',
  failed: 'tasks.async-task.failed',
  cancelled: 'tasks.async-task.cancelled',
} as const;

/** The state transition and its safe business event either both commit or both roll back. */
export async function completeAsyncTasks(
  values: Partial<typeof asyncTasks.$inferInsert> & { status: keyof typeof TERMINAL_EVENTS; completedAt: Date },
  where: SQL | undefined,
): Promise<AsyncTaskRow[]> {
  if (!where) throw new Error('Task completion requires a state transition condition');
  return commitTaskStateTransaction(async (tx) => {
    const rows = await tx.update(asyncTasks).set(values).where(where).returning();
    if (rows.length === 0) return rows;
    await settleTaskState(tx, rows);
    const references = await tx
      .select({
        taskId: asyncTaskSubjects.taskId,
        tenantId: asyncTaskSubjects.tenantId,
        type: asyncTaskSubjects.entityType,
        key: asyncTaskSubjects.entityKey,
        role: asyncTaskSubjects.role,
      })
      .from(asyncTaskSubjects)
      .where(
        inArray(
          asyncTaskSubjects.taskId,
          rows.map((row) => row.id),
        ),
      );
    const byTask = Map.groupBy(references, (subject) => subject.taskId);
    for (const row of rows) {
      const subjects = (byTask.get(row.id) ?? [])
        .filter((subject) => subject.tenantId === row.tenantId)
        .map(({ type, key, role }) => ({ type, key, role }));
      const source = { type: 'tasks.async', key: String(row.id) } as const;
      await recordDomainEvent(tx, {
        eventType: TERMINAL_EVENTS[values.status],
        payload: { taskType: row.taskType, status: values.status, attempt: row.attempts },
        subjects: subjects.length ? subjects : [{ ...source, role: 'primary' }],
        source,
        tenantId: row.tenantId,
        correlationId: row.correlationId,
        parentRef: row.parentRef,
        // A manual restart resets attempts; the persisted completion time separates execution rounds.
        dedupeKey: `async-task:${row.id}:${values.status}:${row.attempts}:${row.completedAt!.getTime()}`,
      });
    }
    return rows;
  });
}
