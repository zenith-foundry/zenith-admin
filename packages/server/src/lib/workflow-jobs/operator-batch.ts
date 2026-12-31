import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { workflowJobCapabilities } from '@zenith/shared/workflow';
import { db } from '../../db';
import { workflowJobs, workflowJobExecutions } from '../../db/schema';
import type { DbTransaction } from '../../db/types';
import { runJobSettlement } from './registry';
import { publishWorkflowJobPickup } from './publication';
import { deferTransactionEffectIfActive } from '../transaction-effects';

export const clearedLease = {
  leaseToken: null,
  leaseUntil: null,
  executionDeadline: null,
  lockedAt: null,
  lockedBy: null,
};
const dbNow = sql`clock_timestamp()`;
export const executionDurationMs = sql`greatest(0, floor(extract(epoch from (clock_timestamp() - ${workflowJobExecutions.startedAt})) * 1000))::integer`;
export const retryValues = {
  status: 'pending',
  generation: sql`${workflowJobs.generation} + 1`,
  attempts: 0,
  lastError: null,
  result: null,
  pausedRemainingMs: null,
  ...clearedLease,
} as const;
export const cancelValues = {
  status: 'canceled',
  generation: sql`${workflowJobs.generation} + 1`,
  pausedRemainingMs: null,
  ...clearedLease,
} as const;

async function lockOperatorJobs(tx: DbTransaction, ids: number[], scope: SQL | undefined) {
  const jobs = await tx
    .select({
      id: workflowJobs.id,
      status: workflowJobs.status,
      generation: workflowJobs.generation,
      effectStatus: workflowJobs.effectStatus,
      leaseToken: workflowJobs.leaseToken,
    })
    .from(workflowJobs)
    .where(and(inArray(workflowJobs.id, ids), scope))
    .orderBy(asc(workflowJobs.id))
    .for('update');
  if (jobs.length !== ids.length) throw new HTTPException(404, { message: '选中作业不存在或不在授权范围内' });
  if (jobs.some((job) => job.effectStatus === 'sent_unknown')) {
    throw new HTTPException(409, { message: '选中作业包含外部结果未知项，请先核对' });
  }
  return jobs;
}

export async function retryJobs(
  times: ReadonlyMap<number, Date>,
  scope: SQL | undefined,
  expectedGenerations?: ReadonlyMap<number, number>,
): Promise<number> {
  if (times.size === 0) return 0;
  const affected = await db.transaction(async (tx) => {
    const jobs = await lockOperatorJobs(tx, [...times.keys()], scope);
    if (expectedGenerations && jobs.some(({ id, generation }) => expectedGenerations.get(id) !== generation)) {
      throw new HTTPException(409, { message: '选中作业已变化，请重新预览' });
    }
    const eligible = jobs.filter((job) => workflowJobCapabilities(job).retry).map((job) => job.id);
    if (eligible.length === 0) return 0;
    const schedule = sql.join(
      [...times].map(([id, runAt]) => sql`when ${id} then ${sql.param(runAt, workflowJobs.runAt)}::timestamptz`),
      sql` `,
    );
    const rows = await tx
      .update(workflowJobs)
      .set({ ...retryValues, runAt: sql`case ${workflowJobs.id} ${schedule} end` })
      .where(inArray(workflowJobs.id, eligible))
      .returning({ id: workflowJobs.id, runAt: workflowJobs.runAt });
    return rows.length;
  });
  if (affected > 0 && !deferTransactionEffectIfActive('workflow-job-pickup', publishWorkflowJobPickup)) {
    void publishWorkflowJobPickup();
  }
  return affected;
}

export async function skipJobs(ids: number[], scope: SQL | undefined): Promise<number> {
  if (ids.length === 0) return 0;
  return db.transaction(async (tx) => {
    const jobs = (await lockOperatorJobs(tx, [...new Set(ids)], scope)).filter(
      (job) => workflowJobCapabilities(job).cancel,
    );
    if (jobs.length === 0) return 0;
    const rows = await tx
      .update(workflowJobs)
      .set(cancelValues)
      .where(
        inArray(
          workflowJobs.id,
          jobs.map((job) => job.id),
        ),
      )
      .returning();
    const tokens = jobs.flatMap((job) => (job.leaseToken ? [job.leaseToken] : []));
    if (tokens.length) {
      await tx
        .update(workflowJobExecutions)
        .set({
          status: 'canceled',
          finishedAt: dbNow,
          durationMs: executionDurationMs,
          errorMessage: 'Job canceled by operator',
        })
        .where(and(inArray(workflowJobExecutions.leaseToken, tokens), eq(workflowJobExecutions.status, 'running')));
    }
    for (const row of rows) await runJobSettlement(tx, row);
    return rows.length;
  });
}
