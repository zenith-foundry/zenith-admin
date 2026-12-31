/**
 * 冻结动作计划的执行与审批应用：所有步骤在调用方事务内按顺序执行；
 * 审批前先在同一事务内复验发布版本、主记录 / 各目标修订值、审批人对每个目标的当前权限与关联目标。
 */
import { sql } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import type { AppBuilderFrozenPlan, AppBuilderFrozenValue, AppBuilderRecord } from '@zenith/shared/app-builder';
import { appBuilderFrozenPlanSchema } from '@zenith/shared/app-builder';
import type { AppBuilderCompiledModel } from '../../db/schema/app-builder';
import type { AppBuilderTransactionContext } from './app-builder.service';
import { coerceFieldWriteValue, findCompiledField } from './app-builder-authorization';
import {
  baseMetadataScopeSql,
  buildInsertRecordSql,
  buildSelectRecordSql,
  buildUpdateRecordSql,
  executeRows,
  operationScopePredicateSql,
  rawRecordSelectFieldsSql,
  throwAppBuilderPgError,
  type AppBuilderRawRecordRow,
} from './app-builder-runtime-sql';
import {
  assertOperationGranted,
  assertRelationTargetAllowed,
  finalizeRecordView,
  loadRawRecordRow,
} from './app-builder-runtime-helpers';
import { writeAppBuilderAudit } from './app-builder-audit';
import { getRuntimeModel } from './app-builder.service';

function resolveFrozenValue(
  value: AppBuilderFrozenValue,
  createdIds: ReadonlyMap<string, number>,
): string | number | boolean | null {
  if (typeof value === 'object' && value !== null) {
    const id = createdIds.get(value.step);
    if (id === undefined) {
      throw new HTTPException(409, { message: `步骤记录「${value.step}」尚未创建，无法执行写入` });
    }
    return id;
  }
  return value;
}

function resolveStepValues(
  values: Readonly<Record<string, AppBuilderFrozenValue>>,
  createdIds: ReadonlyMap<string, number>,
): Record<string, string | number | boolean | null> {
  const resolved: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(values)) resolved[key] = resolveFrozenValue(value, createdIds);
  return resolved;
}

function archiveAssignments(actorId: number) {
  return sql`"archived_at" = now(), "archived_by" = ${actorId}`;
}

async function executeFrozenSteps(input: {
  readonly ctx: AppBuilderTransactionContext;
  readonly plan: AppBuilderFrozenPlan;
  readonly mode: 'immediate' | 'approval';
}): Promise<AppBuilderRecord> {
  const { ctx, plan, mode } = input;
  const mainModel = getRuntimeModel(ctx.modelsByKey, plan.main.model);
  const createdIds = new Map<string, number>();
  const updatedRevisions = new Map<string, number>();
  const actorId = ctx.actor.userId;
  const scopeOperation = (stepKind: 'update' | 'archive' | 'relate') => {
    if (mode === 'approval') return 'approve' as const;
    return stepKind === 'archive' ? ('archive' as const) : ('update' as const);
  };
  for (const step of plan.steps) {
    if (step.kind === 'create') {
      const model = getRuntimeModel(ctx.modelsByKey, step.model);
      const values = resolveStepValues(step.values, createdIds);
      const query = buildInsertRecordSql({
        model,
        app: ctx.app,
        actor: ctx.actor,
        actorId,
        departmentId: ctx.departmentId,
        values,
      });
      let row: AppBuilderRawRecordRow | undefined;
      try {
        [row] = await executeRows<AppBuilderRawRecordRow>(ctx.tx, query);
      } catch (error) {
        throwAppBuilderPgError(error, model);
      }
      if (!row) throw new HTTPException(500, { message: '动作创建记录失败' });
      const recordId = Number(row.id);
      createdIds.set(step.key, recordId);
      await writeAppBuilderAudit(ctx.tx, {
        tenantId: ctx.app.tenantId,
        appId: ctx.app.id,
        actorId,
        model: model.key,
        recordId,
        event: 'record.created',
      });
      continue;
    }
    const model = getRuntimeModel(ctx.modelsByKey, step.model);
    const scopePredicate = operationScopePredicateSql(model, ctx.actor, scopeOperation(step.kind), ctx.departmentId);
    const recordKey = `${step.model}:${step.recordId}`;
    const expectedRevision = updatedRevisions.get(recordKey) ?? step.expectedRevision;
    if (step.kind === 'update') {
      const values = resolveStepValues(step.values, createdIds);
      const query = buildUpdateRecordSql({
        model,
        app: ctx.app,
        actor: ctx.actor,
        actorId,
        departmentId: ctx.departmentId,
        recordId: step.recordId,
        expectedRevision,
        values,
        scopePredicate,
      });
      let row: AppBuilderRawRecordRow | undefined;
      try {
        [row] = await executeRows<AppBuilderRawRecordRow>(ctx.tx, query);
      } catch (error) {
        throwAppBuilderPgError(error, model);
      }
      if (!row) throw new HTTPException(409, { message: '目标记录已发生变化，无法应用动作写入' });
      updatedRevisions.set(recordKey, Number(row.revision));
      await writeAppBuilderAudit(ctx.tx, {
        tenantId: ctx.app.tenantId,
        appId: ctx.app.id,
        actorId,
        model: model.key,
        recordId: step.recordId,
        event: 'record.updated',
      });
      continue;
    }
    if (step.kind === 'archive') {
      const query = buildUpdateRecordSql({
        model,
        app: ctx.app,
        actor: ctx.actor,
        actorId,
        departmentId: ctx.departmentId,
        recordId: step.recordId,
        expectedRevision,
        values: {},
        extraAssignments: [archiveAssignments(actorId)],
        scopePredicate,
      });
      let row: AppBuilderRawRecordRow | undefined;
      try {
        [row] = await executeRows<AppBuilderRawRecordRow>(ctx.tx, query);
      } catch (error) {
        throwAppBuilderPgError(error, model);
      }
      if (!row) throw new HTTPException(409, { message: '目标记录已发生变化，无法应用动作归档' });
      await writeAppBuilderAudit(ctx.tx, {
        tenantId: ctx.app.tenantId,
        appId: ctx.app.id,
        actorId,
        model: model.key,
        recordId: step.recordId,
        event: 'record.archived',
      });
      continue;
    }
    const targetValue =
      step.target.kind === 'record'
        ? step.target.recordId
        : resolveFrozenValue({ kind: 'step_record', step: step.target.step }, createdIds);
    const query = buildUpdateRecordSql({
      model,
      app: ctx.app,
      actor: ctx.actor,
      actorId,
      departmentId: ctx.departmentId,
      recordId: step.recordId,
      expectedRevision,
      values: { [step.field]: Number(targetValue) },
      scopePredicate,
    });
    let row: AppBuilderRawRecordRow | undefined;
    try {
      [row] = await executeRows<AppBuilderRawRecordRow>(ctx.tx, query);
    } catch (error) {
      throwAppBuilderPgError(error, model);
    }
    if (!row) throw new HTTPException(409, { message: '关联赋值目标记录已发生变化，无法应用动作' });
    updatedRevisions.set(recordKey, Number(row.revision));
    await writeAppBuilderAudit(ctx.tx, {
      tenantId: ctx.app.tenantId,
      appId: ctx.app.id,
      actorId,
      model: model.key,
      recordId: step.recordId,
      event: 'record.updated',
    });
  }
  const rows = await executeRows<AppBuilderRawRecordRow>(
    ctx.tx,
    buildSelectRecordSql({
      model: mainModel,
      recordId: plan.main.recordId,
      selectFields: rawRecordSelectFieldsSql(mainModel),
      extraWhere: [baseMetadataScopeSql(ctx.app)],
    }),
  );
  const mainRow = rows[0];
  if (!mainRow) throw new HTTPException(409, { message: '动作主记录已不存在' });
  const { record } = await finalizeRecordView(ctx.tx, ctx, mainModel, mainRow);
  return record;
}

export async function executeImmediateActionPlan(
  ctx: AppBuilderTransactionContext,
  plan: AppBuilderFrozenPlan,
): Promise<AppBuilderRecord> {
  return executeFrozenSteps({ ctx, plan, mode: 'immediate' });
}

async function validateFrozenValue(
  ctx: AppBuilderTransactionContext,
  model: AppBuilderCompiledModel,
  values: Readonly<Record<string, AppBuilderFrozenValue>>,
  createdSteps: ReadonlyMap<string, string>,
  stepKey: string,
): Promise<string | null> {
  for (const [fieldKey, value] of Object.entries(values)) {
    const field = findCompiledField(model, fieldKey);
    if (!field) return `冻结方案包含模型「${model.label}」不存在的字段「${fieldKey}」`;
    if (typeof value === 'object' && value !== null) {
      const createdModel = createdSteps.get(value.step);
      if (!createdModel) return `冻结方案引用了尚未创建或无效的步骤「${value.step}」`;
      if (field.type !== 'relation' || field.targetModel !== createdModel) {
        return `冻结方案的步骤记录引用与字段「${field.label}」不匹配`;
      }
      if (value.step === stepKey) return `冻结方案不能自引用步骤「${stepKey}」`;
      continue;
    }
    try {
      coerceFieldWriteValue(field, value);
    } catch (error) {
      if (error instanceof HTTPException) return error.message;
      return `冻结方案字段「${field.label}」值格式不正确`;
    }
    if (field.type === 'relation' && value !== null) {
      try {
        await assertRelationTargetAllowed(ctx.tx, ctx, field, Number(value), ctx.actor, ctx.departmentId);
      } catch (error) {
        if (error instanceof HTTPException) return error.message;
        throw error;
      }
    }
  }
  return null;
}

async function validateApprovalPlan(input: {
  readonly ctx: AppBuilderTransactionContext;
  readonly plan: AppBuilderFrozenPlan;
  readonly change: {
    readonly requestedBy: number;
    readonly releaseVersion: number;
    readonly action: string;
    readonly model: string;
    readonly recordId: number;
    readonly recordRevision: number;
  };
}): Promise<void> {
  const { ctx, plan, change } = input;
  if (ctx.actor.userId === change.requestedBy) {
    throw new HTTPException(403, { message: '当前用户无权审批自己的变更' });
  }
  if (change.releaseVersion !== ctx.release.version) {
    throw new HTTPException(409, { message: '变更基于旧的应用发布版本，无法应用' });
  }
  const mainModel = getRuntimeModel(ctx.modelsByKey, plan.main.model);
  const action = mainModel.actions.find((item) => item.key === plan.action.key);
  if (
    !action ||
    action.mode === 'immediate' ||
    action.mode !== plan.action.mode ||
    plan.action.key !== change.action ||
    plan.main.model !== change.model ||
    plan.main.recordId !== change.recordId ||
    plan.main.revision !== change.recordRevision
  ) {
    throw new HTTPException(409, { message: '动作定义或提案绑定已变化，无法应用' });
  }
  assertOperationGranted(mainModel, ctx.actor, 'approve');
  const mainPredicate = operationScopePredicateSql(mainModel, ctx.actor, 'approve', ctx.departmentId);
  const mainRow = await loadRawRecordRow(ctx.tx, ctx, mainModel, plan.main.recordId, {
    predicate: mainPredicate,
    lock: true,
    notFoundMessage: '主记录不存在或审批人无权审批',
  });
  if (Number(mainRow.revision) !== plan.main.revision) {
    throw new HTTPException(409, { message: '主记录已发生变化，无法应用已冻结的变更' });
  }
  const createdSteps = new Map<string, string>();
  for (const step of plan.steps) {
    const model = getRuntimeModel(ctx.modelsByKey, step.model);
    if (step.kind === 'create') {
      assertOperationGranted(model, ctx.actor, 'approve');
      const error = await validateFrozenValue(ctx, model, step.values, createdSteps, step.key);
      if (error) throw new HTTPException(409, { message: error });
      for (const field of model.fields) {
        if (!field.required) continue;
        const value = step.values[field.key];
        if (value === undefined || value === null) {
          throw new HTTPException(409, { message: `冻结方案缺少必填字段「${field.label}」` });
        }
      }
      createdSteps.set(step.key, model.key);
      continue;
    }
    assertOperationGranted(model, ctx.actor, 'approve');
    const predicate = operationScopePredicateSql(model, ctx.actor, 'approve', ctx.departmentId);
    const row = await loadRawRecordRow(ctx.tx, ctx, model, step.recordId, {
      predicate,
      lock: true,
      notFoundMessage: '目标记录不存在或审批人无权审批该记录',
    });
    if (Number(row.revision) !== step.expectedRevision) {
      throw new HTTPException(409, { message: '目标记录已发生变化，无法应用已冻结的变更' });
    }
    if (step.kind === 'archive') continue;
    if (step.kind === 'update') {
      const error = await validateFrozenValue(ctx, model, step.values, createdSteps, step.key);
      if (error) throw new HTTPException(409, { message: error });
      continue;
    }
    const field = findCompiledField(model, step.field);
    if (!field || field.type !== 'relation' || field.targetModel !== step.targetModel) {
      throw new HTTPException(409, { message: '冻结方案的关联字段定义已变化' });
    }
    if (step.target.kind === 'record') {
      try {
        await assertRelationTargetAllowed(ctx.tx, ctx, field, step.target.recordId, ctx.actor, ctx.departmentId);
      } catch (error) {
        if (error instanceof HTTPException) throw new HTTPException(409, { message: error.message });
        throw error;
      }
    } else {
      const createdModel = createdSteps.get(step.target.step);
      if (!createdModel || createdModel !== step.targetModel) {
        throw new HTTPException(409, { message: '冻结方案引用的步骤记录无效' });
      }
    }
  }
}

export async function applyApprovedChangeInTransaction(
  ctx: AppBuilderTransactionContext,
  change: {
    readonly requestedBy: number;
    readonly releaseVersion: number;
    readonly action: string;
    readonly model: string;
    readonly recordId: number;
    readonly recordRevision: number;
    readonly values: unknown;
    readonly plan: unknown;
  },
): Promise<AppBuilderRecord> {
  const parsed = appBuilderFrozenPlanSchema.safeParse(change.plan);
  if (!parsed.success) throw new HTTPException(409, { message: '冻结的变更方案格式无效，无法应用' });
  await validateApprovalPlan({ ctx, plan: parsed.data, change });
  return executeFrozenSteps({ ctx, plan: parsed.data, mode: 'approval' });
}
