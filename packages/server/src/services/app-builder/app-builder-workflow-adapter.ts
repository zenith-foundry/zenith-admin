import { and, eq, isNull } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { APP_BUILDER_WORKFLOW_BUSINESS_TYPE } from '@zenith/shared/app-builder';
import { appBuilderApps, appBuilderChanges, roles, userRoles, users } from '../../db/schema';
import type { DbExecutor, DbTransaction } from '../../db/types';
import { currentUserOrNull } from '../../lib/context';
import { exactTenantCondition, getEffectiveTenantId } from '../../lib/tenant';
import type { WorkflowBusinessAdapter } from '../../lib/workflow-business-types';
import { actorFromUser, type AppBuilderActor } from './app-builder-authorization';
import { finishAppBuilderChange, type AppBuilderChangeRow } from './app-builder-change-store';
import { assertAppBuilderApprover } from './app-builder-changes.service';
import { applyApprovedChangeInTransaction } from './app-builder-runtime.service';
import { applyAppBuilderFence, loadActiveReleaseContext, resolveActorDepartmentId } from './app-builder.service';

type InstanceReference = { id: number; tenantId: number | null; bizId?: string | null; definitionId: number };

function changeIdOf(instance: InstanceReference) {
  const id = Number(instance.bizId);
  if (!Number.isSafeInteger(id) || id <= 0 || String(id) !== instance.bizId) {
    throw new HTTPException(409, { message: '流程业务关联无效' });
  }
  return id;
}

function changeCondition(instance: InstanceReference) {
  return and(
    eq(appBuilderChanges.id, changeIdOf(instance)),
    exactTenantCondition(appBuilderChanges.tenantId, instance.tenantId),
    eq(appBuilderChanges.workflowDefinitionId, instance.definitionId),
  );
}

async function getBoundChange(executor: DbExecutor, instance: InstanceReference) {
  const [change] = await executor
    .select()
    .from(appBuilderChanges)
    .where(and(changeCondition(instance), eq(appBuilderChanges.workflowInstanceId, instance.id)));
  if (!change) throw new HTTPException(409, { message: '流程未关联到此变更申请' });
  return change;
}

async function approvalContext(tx: DbTransaction, change: AppBuilderChangeRow, actor: AppBuilderActor) {
  const [app] = await tx
    .select()
    .from(appBuilderApps)
    .where(and(eq(appBuilderApps.id, change.appId), exactTenantCondition(appBuilderApps.tenantId, change.tenantId)))
    .for('share');
  if (!app) throw new HTTPException(404, { message: '变更所属应用不存在' });
  await applyAppBuilderFence(tx, app);
  const departmentId = await resolveActorDepartmentId(tx, actor);
  return { tx, actor, departmentId, ...(await loadActiveReleaseContext(tx, app)) };
}

/** An automated transition may finish an already reviewed workflow. Re-evaluate the last human actor. */
async function approvedActor(executor: DbExecutor, change: AppBuilderChangeRow): Promise<AppBuilderActor> {
  const user = currentUserOrNull();
  const actorId = change.workflowApproverId;
  if (!actorId || actorId === change.requestedBy) throw new HTTPException(403, { message: '流程缺少独立人工审批' });
  if (user?.userId === actorId && getEffectiveTenantId(user) === change.tenantId) return actorFromUser(user);
  const rows = await executor
    .select({ role: roles.code })
    .from(users)
    .innerJoin(
      userRoles,
      and(eq(userRoles.userId, users.id), exactTenantCondition(userRoles.tenantId, change.tenantId)),
    )
    .innerJoin(
      roles,
      and(
        eq(roles.id, userRoles.roleId),
        eq(roles.status, 'enabled'),
        exactTenantCondition(roles.tenantId, change.tenantId),
      ),
    )
    .where(
      and(eq(users.id, actorId), eq(users.status, 'enabled'), exactTenantCondition(users.tenantId, change.tenantId)),
    );
  return { userId: actorId, roles: rows.map(({ role }) => role) };
}

export const appBuilderWorkflowAdapter: WorkflowBusinessAdapter = {
  businessType: APP_BUILDER_WORKFLOW_BUSINESS_TYPE,
  businessLaunchOnly: true,
  businessDraftLocked: true,
  async attachInTransaction(tx, instance) {
    const [bound] = await tx
      .update(appBuilderChanges)
      .set({ workflowInstanceId: instance.id })
      .where(
        and(
          changeCondition(instance),
          eq(appBuilderChanges.status, 'pending'),
          eq(appBuilderChanges.requestedBy, instance.initiatorId),
          isNull(appBuilderChanges.workflowInstanceId),
        ),
      )
      .returning({ id: appBuilderChanges.id });
    if (!bound) throw new HTTPException(409, { message: '无法关联此变更申请与流程' });
  },
  async prepareApproval({ instance, actor, formUpdates }) {
    if (Object.keys(formUpdates ?? {}).length) throw new HTTPException(403, { message: '审批中不能修改已冻结的申请' });
    return {
      assertInTransaction: async (tx) => {
        const change = await getBoundChange(tx, instance);
        if (change.status !== 'pending') throw new HTTPException(409, { message: '变更已处理' });
        const user = currentUserOrNull();
        if (!user || user.userId !== actor.userId || getEffectiveTenantId(user) !== change.tenantId) {
          throw new HTTPException(403, { message: '须由有权的独立审批人通过任务办理此变更' });
        }
        await assertAppBuilderApprover(await approvalContext(tx, change, actorFromUser(user)), change);
        await tx
          .update(appBuilderChanges)
          .set({ workflowApproverId: actor.userId })
          .where(
            and(
              changeCondition(instance),
              eq(appBuilderChanges.workflowInstanceId, instance.id),
              eq(appBuilderChanges.status, 'pending'),
            ),
          );
      },
    };
  },
  async onOutcomeInTransaction(tx, instance, actorId) {
    const outcome = instance.status;
    if (!['approved', 'rejected', 'withdrawn', 'returned', 'cancelled'].includes(outcome)) return;
    const change = await getBoundChange(tx, instance);
    if (change.status !== 'pending') return;
    if (outcome !== 'approved') {
      await finishAppBuilderChange(tx, change, actorId, outcome === 'rejected' ? 'rejected' : 'cancelled');
      return;
    }
    let status: 'applied' | 'conflict' = 'conflict';
    try {
      await tx.transaction(async (savepoint) => {
        const actor = await approvedActor(savepoint, change);
        const ctx = await approvalContext(savepoint, change, actor);
        await assertAppBuilderApprover(ctx, change);
        await applyApprovedChangeInTransaction(ctx, {
          actor: ctx.actor,
          modelKey: change.model,
          recordId: change.recordId,
          actionKey: change.action,
          values: change.values,
          expectedRecordRevision: change.recordRevision,
          releaseVersion: change.releaseVersion,
          changeId: change.id,
        });
      });
      status = 'applied';
    } catch (error) {
      if (!(error instanceof HTTPException) || ![400, 403, 404, 409, 422].includes(error.status)) throw error;
    }
    await finishAppBuilderChange(tx, change, change.workflowApproverId ?? actorId, status);
  },
  assertDeletable() {
    throw new HTTPException(409, { message: '应用变更审批需保留流程审计记录' });
  },
};
