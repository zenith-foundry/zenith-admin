import type {
  AppBuilderChangeStatus,
  AppBuilderFrozenPlan,
  AppBuilderPendingChange,
  AppBuilderRecordValues,
} from '@zenith/shared/app-builder';
import { appBuilderFrozenPlanSchema, summarizeFrozenPlan } from '@zenith/shared/app-builder';
import { and, eq, sql } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { appBuilderChanges } from '../../db/schema';
import type { DbExecutor, DbTransaction } from '../../db/types';
import { formatDateTime } from '../../lib/datetime';
import { exactTenantCondition } from '../../lib/tenant';
import { writeAppBuilderAudit } from './app-builder-audit';

export type AppBuilderChangeRow = typeof appBuilderChanges.$inferSelect;
type NewChange = Omit<
  typeof appBuilderChanges.$inferInsert,
  'id' | 'status' | 'revision' | 'decidedBy' | 'decidedAt' | 'createdAt' | 'updatedAt' | 'values' | 'plan'
> & {
  values: AppBuilderRecordValues;
  plan: AppBuilderFrozenPlan;
};

export function changeInApp(appId: number, tenantId: number | null) {
  return and(eq(appBuilderChanges.appId, appId), exactTenantCondition(appBuilderChanges.tenantId, tenantId));
}

export function presentAppBuilderChange(row: AppBuilderChangeRow): AppBuilderPendingChange {
  const parsedPlan = row.plan ? appBuilderFrozenPlanSchema.safeParse(row.plan) : null;
  const plan = parsedPlan?.success ? parsedPlan.data : undefined;
  return {
    id: row.id,
    model: row.model,
    recordId: row.recordId,
    action: row.action,
    ...(plan ? { actionLabel: plan.action.label, mode: plan.action.mode, steps: summarizeFrozenPlan(plan) } : {}),
    status: row.status,
    revision: row.revision,
    requestedBy: row.requestedBy,
    workflowInstanceId: row.workflowInstanceId,
    createdAt: formatDateTime(row.createdAt),
    ...(row.values ? { inputs: row.values } : plan ? { inputs: plan.inputs } : {}),
  };
}

export async function insertAppBuilderChange(tx: DbTransaction, input: NewChange): Promise<AppBuilderChangeRow> {
  const [change] = await tx.insert(appBuilderChanges).values(input).onConflictDoNothing().returning();
  if (!change) throw new HTTPException(409, { message: '该记录已有待审批的变更' });
  await writeAppBuilderAudit(tx, {
    tenantId: change.tenantId,
    appId: change.appId,
    actorId: change.requestedBy,
    model: change.model,
    recordId: change.recordId,
    event: 'change.requested',
  });
  return change;
}

export async function loadAppBuilderChange(
  executor: DbExecutor,
  appId: number,
  tenantId: number | null,
  id: number,
): Promise<AppBuilderChangeRow> {
  const [change] = await executor
    .select()
    .from(appBuilderChanges)
    .where(and(changeInApp(appId, tenantId), eq(appBuilderChanges.id, id)));
  if (!change) throw new HTTPException(404, { message: '未找到此变更申请' });
  return change;
}

/** Advance only the frozen proposal that was authorized and locked by the caller. */
export async function finishAppBuilderChange(
  tx: DbTransaction,
  change: AppBuilderChangeRow,
  actorId: number | null,
  status: Exclude<AppBuilderChangeStatus, 'pending'>,
): Promise<AppBuilderChangeRow> {
  const [updated] = await tx
    .update(appBuilderChanges)
    .set({ status, decidedAt: new Date(), decidedBy: actorId, revision: sql`${appBuilderChanges.revision} + 1` })
    .where(
      and(
        changeInApp(change.appId, change.tenantId),
        eq(appBuilderChanges.id, change.id),
        eq(appBuilderChanges.revision, change.revision),
        eq(appBuilderChanges.status, 'pending'),
      ),
    )
    .returning();
  if (!updated) throw new HTTPException(409, { message: '该变更已被处理，请刷新后重试' });
  await writeAppBuilderAudit(tx, {
    tenantId: change.tenantId,
    appId: change.appId,
    actorId,
    model: change.model,
    recordId: change.recordId,
    event: `change.${status}`,
  });
  return updated;
}
