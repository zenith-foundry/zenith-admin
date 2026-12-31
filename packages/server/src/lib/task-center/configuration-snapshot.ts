import { eq } from 'drizzle-orm';
import { db } from '../../db';
import { asyncTaskConfigurationSnapshots } from '../../db/schema';
import type { DbTransaction } from '../../db/types';

export async function storeTaskConfigurationSnapshot(
  tx: DbTransaction,
  taskId: number,
  tenantId: number | null,
  snapshot: Record<string, unknown> | undefined,
): Promise<void> {
  if (snapshot) await tx.insert(asyncTaskConfigurationSnapshots).values({ taskId, tenantId, snapshot });
}

/** Called by handlers after the worker has claimed the authorized task. */
export async function readTaskConfigurationSnapshot<T extends Record<string, unknown>>(
  taskId: number,
): Promise<Partial<T>> {
  const [row] = await db
    .select({ snapshot: asyncTaskConfigurationSnapshots.snapshot })
    .from(asyncTaskConfigurationSnapshots)
    .where(eq(asyncTaskConfigurationSnapshots.taskId, taskId))
    .limit(1);
  return (row?.snapshot ?? {}) as Partial<T>;
}
