/**
 * 应用搭建平台运行时服务：动态强类型表的记录查询 / 变更 / 动作审批辅助。
 *
 * 所有动态表访问都在带租户 + app fence 的事务中进行；授权按字段 / 操作分别下推到 SQL
 * （多角色按命中角色窗口合并，不交叉并集），并校验关联目标记录的行范围。
 */
import { sql, type SQL } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import type { QueryOutputOf } from '@zenith/shared/core';
import {
  APP_BUILDER_LIMITS,
  APP_BUILDER_WORKFLOW_BUSINESS_TYPE,
  appBuilderContract,
  type AppBuilderAction,
  type AppBuilderActionOutcome,
  type AppBuilderExportRecords,
  type AppBuilderPolicyOperation,
  type AppBuilderRecord,
  type AppBuilderRecordValues,
  type CreateAppBuilderRecordInput,
  type ExecuteAppBuilderActionInput,
  type UpdateAppBuilderRecordInput,
} from '@zenith/shared/app-builder';
import type { DbTransaction } from '../../db/types';
import type { AppBuilderCompiledField, AppBuilderCompiledModel } from '../../db/schema/app-builder';
import type { AppBuilderTransactionContext } from './app-builder.service';
import {
  getRuntimeModel,
  resolveActorDepartmentId,
  withAppBuilderRecordTransaction,
  withAppBuilderRuntimeTransaction,
} from './app-builder.service';
import {
  coerceFieldWriteValue,
  findCompiledField,
  parseRecordFilters,
  resolveRecordSort,
  resolveRowGrants,
  type AppBuilderActor,
} from './app-builder-authorization';
import {
  allFieldValues,
  buildInsertRecordSql,
  buildModelAclSql,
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
  findAction,
  loadRawRecordRow,
  mapRecordRowsWithMasking,
  prepareWriteValues,
  resolveReadableUnion,
  validatePreparedRelations,
  validateRelationFilterTargets,
} from './app-builder-runtime-helpers';
import { insertAppBuilderChange, presentAppBuilderChange } from './app-builder-change-store';
import { writeAppBuilderAudit } from './app-builder-audit';
import { pageOffset } from '../../lib/pagination';
import { withDbExecutor } from '../../db';
import { createBusinessInstance } from '../workflow/public/business-launch';
import { assertAppBuilderWorkflowBinding } from './app-builder-workflow-definitions';
import { loadAppBuilderChange } from './app-builder-change-store';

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
  assertReservedFieldsUnchanged(model, prepared, existingValues);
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

async function executeDirectAction(
  ctx: AppBuilderTransactionContext,
  model: AppBuilderCompiledModel,
  action: AppBuilderAction,
  recordId: number,
  input: ExecuteAppBuilderActionInput,
): Promise<AppBuilderRecord> {
  const operation = action.kind === 'update' ? 'update' : 'archive';
  assertOperationGranted(model, ctx.actor, operation);
  const predicate = operationScopePredicateSql(model, ctx.actor, operation, ctx.departmentId);
  const row = await loadRawRecordRow(ctx.tx, ctx, model, recordId, { predicate, lock: true });
  if (Number(row.revision) !== input.expectedRevision) {
    throw new HTTPException(409, { message: '记录已被更新，请刷新后重试' });
  }
  const existingValues = allFieldValues(model, row);
  const rowMeta = rowScopeMetaOf(row);
  if (action.kind === 'archive') {
    if (Object.keys(input.values).length > 0) {
      throw new HTTPException(400, { message: `归档动作「${action.label}」不接受字段值` });
    }
    const updateQuery = buildUpdateRecordSql({
      model,
      app: ctx.app,
      actor: ctx.actor,
      actorId: ctx.actor.userId,
      departmentId: ctx.departmentId,
      recordId,
      expectedRevision: input.expectedRevision,
      values: {},
      extraAssignments: [sql`"archived_at" = now()`, sql`"archived_by" = ${ctx.actor.userId}`],
      scopePredicate: predicate,
    });
    let archivedRow: AppBuilderRawRecordRow | undefined;
    try {
      [archivedRow] = await executeRows<AppBuilderRawRecordRow>(ctx.tx, updateQuery);
    } catch (error) {
      throwAppBuilderPgError(error, model);
    }
    if (!archivedRow) throw new HTTPException(409, { message: '记录已被更新，请刷新后重试' });
    await writeAppBuilderAudit(ctx.tx, {
      tenantId: ctx.app.tenantId,
      appId: ctx.app.id,
      actorId: ctx.actor.userId,
      model: model.key,
      recordId,
      event: 'record.archived',
    });
    const { record } = await finalizeRecordView(ctx.tx, ctx, model, archivedRow);
    return record;
  }
  for (const key of Object.keys(input.values)) {
    if (!action.fields.includes(key)) {
      throw new HTTPException(400, { message: `动作「${action.label}」不支持修改字段「${key}」` });
    }
  }
  const prepared = prepareWriteValues(model, ctx.actor, 'update', input.values, ctx.departmentId, rowMeta);
  assertReservedFieldsUnchanged(model, prepared, existingValues);
  for (const key of Object.keys(prepared)) {
    if (!action.fields.includes(key)) {
      throw new HTTPException(400, { message: `动作「${action.label}」不支持修改字段「${key}」` });
    }
  }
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

async function submitActionApproval(
  ctx: AppBuilderTransactionContext,
  model: AppBuilderCompiledModel,
  action: AppBuilderAction,
  recordId: number,
  input: ExecuteAppBuilderActionInput,
): Promise<AppBuilderActionOutcome> {
  const operation = action.kind === 'update' ? 'update' : 'archive';
  assertOperationGranted(model, ctx.actor, operation);
  const predicate = operationScopePredicateSql(model, ctx.actor, operation, ctx.departmentId);
  const row = await loadRawRecordRow(ctx.tx, ctx, model, recordId, { predicate, lock: true });
  if (Number(row.revision) !== input.expectedRevision) {
    throw new HTTPException(409, { message: '记录已被更新，请刷新后重试' });
  }
  const rowMeta = rowScopeMetaOf(row);
  let frozenValues: Record<string, string | number | boolean | null> = {};
  if (action.kind === 'archive') {
    if (Object.keys(input.values).length > 0) {
      throw new HTTPException(400, { message: `归档动作「${action.label}」不接受字段值` });
    }
  } else {
    for (const key of Object.keys(input.values)) {
      if (!action.fields.includes(key)) {
        throw new HTTPException(400, { message: `动作「${action.label}」不支持修改字段「${key}」` });
      }
    }
    frozenValues = prepareWriteValues(model, ctx.actor, 'update', input.values, ctx.departmentId, rowMeta);
    await validatePreparedRelations(ctx.tx, ctx, model, frozenValues, ctx.actor, ctx.departmentId);
  }
  const change = await insertAppBuilderChange(ctx.tx, {
    tenantId: ctx.app.tenantId,
    appId: ctx.app.id,
    model: model.key,
    recordId,
    action: action.key,
    releaseVersion: ctx.release.version,
    recordRevision: input.expectedRevision,
    values: frozenValues,
    requestedBy: ctx.actor.userId,
    workflowDefinitionId: action.workflowDefinitionId,
  });
  const definitionId = action.workflowDefinitionId;
  if (definitionId !== undefined) {
    await assertAppBuilderWorkflowBinding(ctx.tx, definitionId, ctx.app.tenantId);
    await withDbExecutor(ctx.tx, () =>
      createBusinessInstance(
        {
          definitionId,
          title: `${ctx.app.name} · ${action.label} #${recordId}`.slice(0, 120),
          bizType: APP_BUILDER_WORKFLOW_BUSINESS_TYPE,
          bizId: String(change.id),
          formData: {
            appName: ctx.app.name,
            modelName: model.label,
            actionName: action.label,
            recordId,
            changeId: change.id,
          },
        },
        (insert) => insert(ctx.tx),
      ),
    );
  }
  const grants = resolveRowGrants(model, ctx.actor, ctx.departmentId, rowScopeMetaOf(row));
  const saved =
    definitionId === undefined ? change : await loadAppBuilderChange(ctx.tx, ctx.app.id, ctx.app.tenantId, change.id);
  return { record: null, change: presentAppBuilderChange(saved, grants.readFields) };
}

export async function executeAppBuilderActionInContext(
  ctx: AppBuilderTransactionContext,
  model: AppBuilderCompiledModel,
  recordId: number,
  input: ExecuteAppBuilderActionInput,
): Promise<AppBuilderActionOutcome> {
  const action = findAction(model, input.action);
  if (action.approval) {
    return submitActionApproval(ctx, model, action, recordId, input);
  }
  const record = await executeDirectAction(ctx, model, action, recordId, input);
  return { record, change: null };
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

/* ────────────────────────── 阶段 4 受信任审批辅助 ────────────────────────── */

export interface ApprovedChangeActionInput {
  readonly actor: AppBuilderActor;
  readonly modelKey: string;
  readonly recordId: number;
  readonly actionKey: string;
  readonly values: AppBuilderRecordValues;
  readonly expectedRecordRevision: number;
  readonly releaseVersion: number;
  readonly changeId?: number;
}

export interface ApprovedChangePlan {
  readonly model: AppBuilderCompiledModel;
  readonly action: AppBuilderAction;
  readonly row: AppBuilderRawRecordRow;
  readonly preparedValues: Record<string, string | number | boolean | null>;
  readonly scopePredicate: SQL;
  readonly approverDepartmentId: number | null;
}

/**
 * 受信任审批边界：仅校验 approver 角色 `approve` 权限 + exact row 的 approver scope +
 * 冻结的 releaseVersion / recordRevision / 动作字段；不要求 approver 拥有请求者的写字段权限。
 * 调用方必须先确认变更单处于待审批且属于本应用，再在同一事务内调用。
 */
export async function evaluateApprovedChangeInTransaction(
  ctx: AppBuilderTransactionContext,
  input: ApprovedChangeActionInput,
): Promise<ApprovedChangePlan> {
  const model = getRuntimeModel(ctx.modelsByKey, input.modelKey);
  const action = findAction(model, input.actionKey);
  if (!action.approval) {
    throw new HTTPException(409, { message: '该动作无需审批，不能通过审批入口执行' });
  }
  if (input.releaseVersion !== ctx.release.version) {
    throw new HTTPException(409, { message: '变更基于旧的应用发布版本，无法应用' });
  }
  assertOperationGranted(model, input.actor, 'approve');
  const approverDepartmentId = await resolveActorDepartmentId(ctx.tx, input.actor);
  const scopePredicate = operationScopePredicateSql(model, input.actor, 'approve', approverDepartmentId);
  const row = await loadRawRecordRow(ctx.tx, ctx, model, input.recordId, {
    predicate: scopePredicate,
    lock: true,
    notFoundMessage: '记录不存在或不在审批人授权范围内',
  });
  if (Number(row.revision) !== input.expectedRecordRevision) {
    throw new HTTPException(409, { message: '记录已发生变化，无法应用已冻结的变更' });
  }
  const preparedValues: Record<string, string | number | boolean | null> = {};
  if (action.kind === 'archive') {
    if (Object.keys(input.values).length > 0) {
      throw new HTTPException(400, { message: `归档动作「${action.label}」不接受字段值` });
    }
  } else {
    for (const [key, rawValue] of Object.entries(input.values)) {
      if (!action.fields.includes(key)) {
        throw new HTTPException(400, { message: `动作「${action.label}」不支持修改字段「${key}」` });
      }
      const field = findCompiledField(model, key);
      if (!field) throw new HTTPException(400, { message: `字段「${key}」不存在` });
      preparedValues[key] = coerceFieldWriteValue(field, rawValue);
    }
    // 审批应用以 approver 的 scope 重新校验关联目标，防止越权关联；写入字段权限使用冻结提案。
    await validatePreparedRelations(
      ctx.tx,
      { ...ctx, actor: input.actor, departmentId: approverDepartmentId },
      model,
      preparedValues,
      input.actor,
      approverDepartmentId,
    );
  }
  return { model, action, row, preparedValues, scopePredicate, approverDepartmentId };
}

export async function assertCanActorApplyApprovedChange(
  ctx: AppBuilderTransactionContext,
  input: ApprovedChangeActionInput,
): Promise<ApprovedChangePlan> {
  return evaluateApprovedChangeInTransaction(ctx, input);
}

export async function canActorApplyApprovedChange(
  ctx: AppBuilderTransactionContext,
  input: ApprovedChangeActionInput,
): Promise<{ ok: true } | { ok: false; status: number; message: string }> {
  try {
    await evaluateApprovedChangeInTransaction(ctx, input);
    return { ok: true };
  } catch (error) {
    if (error instanceof HTTPException) {
      return { ok: false, status: error.status, message: error.message };
    }
    throw error;
  }
}

export async function applyApprovedChangeInTransaction(
  ctx: AppBuilderTransactionContext,
  input: ApprovedChangeActionInput,
): Promise<AppBuilderRecord> {
  const plan = await evaluateApprovedChangeInTransaction(ctx, input);
  const { model, action, preparedValues, scopePredicate, approverDepartmentId } = plan;
  const actorId = input.actor.userId;
  const updateQuery =
    action.kind === 'archive'
      ? buildUpdateRecordSql({
          model,
          app: ctx.app,
          actor: input.actor,
          actorId,
          departmentId: approverDepartmentId,
          recordId: input.recordId,
          expectedRevision: input.expectedRecordRevision,
          values: {},
          extraAssignments: [sql`"archived_at" = now()`, sql`"archived_by" = ${actorId}`],
          scopePredicate,
        })
      : buildUpdateRecordSql({
          model,
          app: ctx.app,
          actor: input.actor,
          actorId,
          departmentId: approverDepartmentId,
          recordId: input.recordId,
          expectedRevision: input.expectedRecordRevision,
          values: preparedValues,
          scopePredicate,
        });
  let updatedRow: AppBuilderRawRecordRow | undefined;
  try {
    [updatedRow] = await executeRows<AppBuilderRawRecordRow>(ctx.tx, updateQuery);
  } catch (error) {
    throwAppBuilderPgError(error, model);
  }
  if (!updatedRow) throw new HTTPException(409, { message: '记录已发生变化，无法应用已冻结的变更' });
  await writeAppBuilderAudit(ctx.tx, {
    tenantId: ctx.app.tenantId,
    appId: ctx.app.id,
    actorId,
    model: model.key,
    recordId: input.recordId,
    event: action.kind === 'archive' ? 'record.archived' : 'record.updated',
  });
  const approvalCtx: AppBuilderTransactionContext = {
    ...ctx,
    actor: input.actor,
    departmentId: approverDepartmentId,
  };
  const { record } = await finalizeRecordView(ctx.tx, approvalCtx, model, updatedRow);
  return record;
}

/** 阶段 4 记录可见性 / 审批列表下推辅助：返回模型表引用、ACL predicate 与部门解析入口。 */
export { buildModelAclSql };

export async function loadApprovalRecordAclInTransaction(
  _tx: DbTransaction,
  ctx: Pick<AppBuilderTransactionContext, 'app' | 'modelsByKey' | 'actor' | 'departmentId'>,
  modelKey: string,
  operations: readonly AppBuilderPolicyOperation[] = ['read', 'approve'],
): Promise<{ table: SQL; predicate: SQL }> {
  const model = getRuntimeModel(ctx.modelsByKey, modelKey);
  const built = buildModelAclSql({
    app: ctx.app,
    model,
    actor: ctx.actor,
    departmentId: ctx.departmentId,
    operations,
    includeArchived: true,
  });
  return built;
}

/** 供阶段 4 读取/校验当前用户在指定模型记录上的审批权限（不执行写入）。 */
export async function loadAppBuilderRecordForApprovalInTransaction(
  ctx: AppBuilderTransactionContext,
  modelKey: string,
  recordId: number,
): Promise<AppBuilderRecord> {
  const model = getRuntimeModel(ctx.modelsByKey, modelKey);
  const predicate = operationScopePredicateSql(model, ctx.actor, 'read', ctx.departmentId);
  const row = await loadRawRecordRow(ctx.tx, ctx, model, recordId, { predicate });
  const { record } = await finalizeRecordView(ctx.tx, ctx, model, row);
  return record;
}

export { withAppBuilderRuntimeTransaction, withAppBuilderRecordTransaction };
export type { AppBuilderCompiledField, AppBuilderCompiledModel };
