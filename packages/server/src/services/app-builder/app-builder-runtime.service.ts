/**
 * 应用搭建平台运行时服务：动态强类型表的记录查询 / 变更 / 动作审批辅助。
 *
 * 所有动态表访问都在带租户 + app fence 的事务中进行；授权按字段 / 操作分别下推到 SQL
 * （多角色按命中角色窗口合并，不交叉并集），并校验关联目标记录的行范围。
 */
import { sql } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import type { QueryOutputOf } from '@zenith/shared/core';
import {
  APP_BUILDER_LIMITS,
  APP_BUILDER_WORKFLOW_BUSINESS_TYPE,
  appBuilderContract,
  type AppBuilderActionOutcome,
  type AppBuilderExportRecords,
  type AppBuilderRecord,
  type AppBuilderRecordValues,
  type CreateAppBuilderRecordInput,
  type ExecuteAppBuilderActionInput,
  type UpdateAppBuilderRecordInput,
} from '@zenith/shared/app-builder';
import type { AppBuilderCompiledField, AppBuilderCompiledModel } from '../../db/schema/app-builder';
import type { AppBuilderTransactionContext } from './app-builder.service';
import {
  getRuntimeModel,
  withAppBuilderRecordTransaction,
  withAppBuilderRuntimeTransaction,
} from './app-builder.service';
import { parseRecordFilters, resolveRecordSort } from './app-builder-authorization';
import {
  allFieldValues,
  buildInsertRecordSql,
  buildOrderBySql,
  buildRecordWhereSql,
  buildUpdateRecordSql,
  executeRows,
  maskedRecordSelectFieldsSql,
  operationScopePredicateSql,
  rowScopeMetaOf,
  tableRef,
  throwAppBuilderPgError,
  type AppBuilderRawRecordRow,
} from './app-builder-runtime-sql';
import {
  assertCreateRequiredFields,
  assertOperationGranted,
  assertReservedFieldsUnchanged,
  finalizeRecordView,
  loadRawRecordRow,
  mapRecordRowsWithMasking,
  prepareWriteValues,
  resolveReadableUnion,
  validatePreparedRelations,
  validateRelationFilterTargets,
} from './app-builder-runtime-helpers';
import { insertAppBuilderChange, loadAppBuilderChange, presentAppBuilderChange } from './app-builder-change-store';
import { writeAppBuilderAudit } from './app-builder-audit';
import { pageOffset } from '../../lib/pagination';
import { withDbExecutor } from '../../db';
import { createBusinessInstance } from '../workflow/public/business-launch';
import { assertAppBuilderWorkflowBinding } from './app-builder-workflow-definitions';
import { planAppBuilderAction } from './app-builder-action-plan';
import { executeImmediateActionPlan } from './app-builder-action-runner';

export async function listAppBuilderRecords(
  appId: number,
  modelKey: string,
  q: QueryOutputOf<typeof appBuilderContract.listRecords>,
): Promise<{ list: AppBuilderRecord[]; total: number; page: number; pageSize: number }> {
  return withAppBuilderRuntimeTransaction(appId, async (ctx) => {
    const model = getRuntimeModel(ctx.modelsByKey, modelKey);
    assertOperationGranted(model, ctx.actor, 'read');
    const readableFields = resolveReadableUnion(model, ctx.actor, ctx.modelsByKey);
    const filters = parseRecordFilters(q.filters, model, readableFields);
    const sort = resolveRecordSort({ sortField: q.sortField, sortDirection: q.sortDirection }, model, readableFields);
    await validateRelationFilterTargets(ctx.tx, ctx, filters);
    const where = buildRecordWhereSql({
      app: ctx.app,
      model,
      modelsByKey: ctx.modelsByKey,
      actor: ctx.actor,
      departmentId: ctx.departmentId,
      filters,
      search: q.search,
    });
    const orderBy = buildOrderBySql(sort, model, ctx.modelsByKey, ctx.actor, ctx.departmentId);
    const selectFields = maskedRecordSelectFieldsSql(model, ctx.actor, ctx.departmentId, {
      modelsByKey: ctx.modelsByKey,
      includeRelationPredicate: true,
    });
    const countQuery = sql`SELECT count(*)::int AS total FROM ${tableRef(model.tableName)} WHERE ${where}`;
    const rowsQuery = sql`SELECT ${selectFields} FROM ${tableRef(model.tableName)} WHERE ${where} ORDER BY ${orderBy} LIMIT ${q.pageSize} OFFSET ${pageOffset(q.page, q.pageSize)}`;
    const [[countRow], rows] = await Promise.all([
      executeRows<{ total: number }>(ctx.tx, countQuery),
      executeRows<AppBuilderRawRecordRow>(ctx.tx, rowsQuery),
    ]);
    const list = await mapRecordRowsWithMasking(ctx.tx, ctx, model, rows);
    return {
      list,
      total: Number(countRow?.total ?? 0),
      page: q.page,
      pageSize: q.pageSize,
    };
  });
}

export async function getAppBuilderRecord(
  appId: number,
  modelKey: string,
  recordId: number,
): Promise<AppBuilderRecord> {
  return withAppBuilderRuntimeTransaction(appId, async (ctx) => {
    const model = getRuntimeModel(ctx.modelsByKey, modelKey);
    assertOperationGranted(model, ctx.actor, 'read');
    const predicate = operationScopePredicateSql(model, ctx.actor, 'read', ctx.departmentId);
    const row = await loadRawRecordRow(ctx.tx, ctx, model, recordId, { predicate });
    const { record } = await finalizeRecordView(ctx.tx, ctx, model, row);
    return record;
  });
}

export async function createAppBuilderRecordInContext(
  ctx: AppBuilderTransactionContext,
  model: AppBuilderCompiledModel,
  values: AppBuilderRecordValues,
): Promise<AppBuilderRecord> {
  assertOperationGranted(model, ctx.actor, 'create');
  const rowMeta = { ownerId: ctx.actor.userId, departmentId: ctx.departmentId };
  const prepared = prepareWriteValues(model, ctx.actor, 'create', values, ctx.departmentId, rowMeta);
  assertCreateRequiredFields(model, ctx.actor, ctx.departmentId, rowMeta, prepared);
  await validatePreparedRelations(ctx.tx, ctx, model, prepared, ctx.actor, ctx.departmentId);
  const query = buildInsertRecordSql({
    model,
    app: ctx.app,
    actor: ctx.actor,
    actorId: ctx.actor.userId,
    departmentId: ctx.departmentId,
    values: prepared,
  });
  let row: AppBuilderRawRecordRow | undefined;
  try {
    [row] = await executeRows<AppBuilderRawRecordRow>(ctx.tx, query);
  } catch (error) {
    throwAppBuilderPgError(error, model);
  }
  if (!row) throw new HTTPException(500, { message: '记录创建失败' });
  await writeAppBuilderAudit(ctx.tx, {
    tenantId: ctx.app.tenantId,
    appId: ctx.app.id,
    actorId: ctx.actor.userId,
    model: model.key,
    recordId: Number(row.id),
    event: 'record.created',
  });
  const { record } = await finalizeRecordView(ctx.tx, ctx, model, row);
  return record;
}

export async function createAppBuilderRecord(
  appId: number,
  modelKey: string,
  input: CreateAppBuilderRecordInput,
): Promise<AppBuilderRecord> {
  return withAppBuilderRuntimeTransaction(appId, async (ctx) => {
    const model = getRuntimeModel(ctx.modelsByKey, modelKey);
    return createAppBuilderRecordInContext(ctx, model, input.values);
  });
}

export async function updateAppBuilderRecordInContext(
  ctx: AppBuilderTransactionContext,
  model: AppBuilderCompiledModel,
  recordId: number,
  input: UpdateAppBuilderRecordInput,
): Promise<AppBuilderRecord> {
  assertOperationGranted(model, ctx.actor, 'update');
  const predicate = operationScopePredicateSql(model, ctx.actor, 'update', ctx.departmentId);
  const row = await loadRawRecordRow(ctx.tx, ctx, model, recordId, { predicate, lock: true });
  if (Number(row.revision) !== input.expectedRevision) {
    throw new HTTPException(409, { message: '记录已被更新，请刷新后重试' });
  }
  const existingValues = allFieldValues(model, row);
  const rowMeta = rowScopeMetaOf(row);
  const prepared = prepareWriteValues(model, ctx.actor, 'update', input.values, ctx.departmentId, rowMeta);
  assertReservedFieldsUnchanged(model, prepared, existingValues, ctx.modelsByKey);
  await validatePreparedRelations(ctx.tx, ctx, model, prepared, ctx.actor, ctx.departmentId);
  const updateQuery = buildUpdateRecordSql({
    model,
    app: ctx.app,
    actor: ctx.actor,
    actorId: ctx.actor.userId,
    departmentId: ctx.departmentId,
    recordId,
    expectedRevision: input.expectedRevision,
    values: prepared,
    scopePredicate: predicate,
  });
  let updatedRow: AppBuilderRawRecordRow | undefined;
  try {
    [updatedRow] = await executeRows<AppBuilderRawRecordRow>(ctx.tx, updateQuery);
  } catch (error) {
    throwAppBuilderPgError(error, model);
  }
  if (!updatedRow) throw new HTTPException(409, { message: '记录已被更新，请刷新后重试' });
  await writeAppBuilderAudit(ctx.tx, {
    tenantId: ctx.app.tenantId,
    appId: ctx.app.id,
    actorId: ctx.actor.userId,
    model: model.key,
    recordId,
    event: 'record.updated',
  });
  const { record } = await finalizeRecordView(ctx.tx, ctx, model, updatedRow);
  return record;
}

export async function updateAppBuilderRecord(
  appId: number,
  modelKey: string,
  recordId: number,
  input: UpdateAppBuilderRecordInput,
): Promise<AppBuilderRecord> {
  return withAppBuilderRuntimeTransaction(appId, async (ctx) => {
    const model = getRuntimeModel(ctx.modelsByKey, modelKey);
    return updateAppBuilderRecordInContext(ctx, model, recordId, input);
  });
}

export async function executeAppBuilderActionInContext(
  ctx: AppBuilderTransactionContext,
  model: AppBuilderCompiledModel,
  recordId: number,
  input: ExecuteAppBuilderActionInput,
): Promise<AppBuilderActionOutcome> {
  const planned = await planAppBuilderAction({
    ctx,
    model,
    recordId,
    actionKey: input.action,
    expectedRevision: input.expectedRevision,
    rawInputs: input.inputs,
  });
  if (planned.action.mode === 'immediate') {
    const record = await executeImmediateActionPlan(ctx, planned.plan);
    return { record, change: null };
  }
  const change = await insertAppBuilderChange(ctx.tx, {
    tenantId: ctx.app.tenantId,
    appId: ctx.app.id,
    model: model.key,
    recordId,
    action: planned.action.key,
    releaseVersion: ctx.release.version,
    recordRevision: planned.plan.main.revision,
    values: planned.plan.inputs,
    plan: planned.plan,
    requestedBy: ctx.actor.userId,
    workflowDefinitionId: planned.action.mode === 'workflow' ? planned.action.workflowDefinitionId : undefined,
  });
  if (planned.action.mode === 'workflow') {
    const definitionId = planned.action.workflowDefinitionId;
    if (definitionId === undefined) {
      throw new HTTPException(409, { message: '工作流审批动作未绑定已发布工作流' });
    }
    await assertAppBuilderWorkflowBinding(ctx.tx, definitionId, ctx.app.tenantId);
    await withDbExecutor(ctx.tx, () =>
      createBusinessInstance(
        {
          definitionId,
          title: `${ctx.app.name} · ${planned.action.label} #${recordId}`.slice(0, 120),
          bizType: APP_BUILDER_WORKFLOW_BUSINESS_TYPE,
          bizId: String(change.id),
          formData: {
            appName: ctx.app.name,
            modelName: model.label,
            actionName: planned.action.label,
            recordId,
            changeId: change.id,
          },
        },
        (insert) => insert(ctx.tx),
      ),
    );
    const saved = await loadAppBuilderChange(ctx.tx, ctx.app.id, ctx.app.tenantId, change.id);
    return { record: null, change: presentAppBuilderChange(saved) };
  }
  return { record: null, change: presentAppBuilderChange(change) };
}

export async function executeAppBuilderAction(
  appId: number,
  modelKey: string,
  recordId: number,
  input: ExecuteAppBuilderActionInput,
): Promise<AppBuilderActionOutcome> {
  return withAppBuilderRecordTransaction(appId, modelKey, recordId, async (ctx) =>
    executeAppBuilderActionInContext(ctx, ctx.model, recordId, input),
  );
}

export async function exportAppBuilderRecords(
  appId: number,
  modelKey: string,
  q: QueryOutputOf<typeof appBuilderContract.exportRecords>,
): Promise<AppBuilderExportRecords> {
  return withAppBuilderRuntimeTransaction(appId, async (ctx) => {
    const model = getRuntimeModel(ctx.modelsByKey, modelKey);
    assertOperationGranted(model, ctx.actor, 'export');
    assertOperationGranted(model, ctx.actor, 'read');
    const readableFields = resolveReadableUnion(model, ctx.actor, ctx.modelsByKey);
    const filters = parseRecordFilters(q.filters, model, readableFields);
    const sort = resolveRecordSort({ sortField: q.sortField, sortDirection: q.sortDirection }, model, readableFields);
    await validateRelationFilterTargets(ctx.tx, ctx, filters);
    const where = buildRecordWhereSql({
      app: ctx.app,
      model,
      modelsByKey: ctx.modelsByKey,
      actor: ctx.actor,
      departmentId: ctx.departmentId,
      filters,
      search: q.search,
    });
    const orderBy = buildOrderBySql(sort, model, ctx.modelsByKey, ctx.actor, ctx.departmentId);
    const selectFields = maskedRecordSelectFieldsSql(model, ctx.actor, ctx.departmentId, {
      modelsByKey: ctx.modelsByKey,
      includeRelationPredicate: true,
    });
    const rowsQuery = sql`SELECT ${selectFields} FROM ${tableRef(model.tableName)} WHERE ${where} ORDER BY ${orderBy} LIMIT ${APP_BUILDER_LIMITS.exportRecords}`;
    const rows = await executeRows<AppBuilderRawRecordRow>(ctx.tx, rowsQuery);
    const records = await mapRecordRowsWithMasking(ctx.tx, ctx, model, rows);
    const columns = model.fields.filter((field) => readableFields.has(field.key)).map((field) => field.key);
    return { columns, rows: records };
  });
}

export { withAppBuilderRuntimeTransaction, withAppBuilderRecordTransaction };
export type { AppBuilderCompiledField, AppBuilderCompiledModel };
