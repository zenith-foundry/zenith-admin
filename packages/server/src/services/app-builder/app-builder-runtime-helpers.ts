/**
 * 应用搭建运行时内部辅助：记录加载、写入值准备、关联目标授权与字段掩码。
 * 拆出以保持 `app-builder-runtime.service.ts` 在文件规模门禁内；所有调用都在已设置 fence 的事务内。
 */
import { sql, type SQL } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import {
  collectAppBuilderActionApprovalProtection,
  type AppBuilderAction,
  type AppBuilderPolicyOperation,
  type AppBuilderRecord,
  type AppBuilderRecordValues,
} from '@zenith/shared/app-builder';
import type { DbTransaction } from '../../db/types';
import type { AppBuilderCompiledField, AppBuilderCompiledModel } from '../../db/schema/app-builder';
import type { AppBuilderTransactionContext } from './app-builder.service';
import {
  canOperateOnRow,
  canWriteFieldOnRow,
  coerceFieldWriteValue,
  findCompiledField,
  policiesForOperation,
  resolveEffectiveReadFields,
  resolveRowGrants,
  type AppBuilderActor,
  type AppBuilderParsedFilter,
} from './app-builder-authorization';
import {
  allFieldValues,
  baseMetadataScopeSql,
  buildSelectRecordSql,
  executeRows,
  mapRecordRow,
  normalizeDecimalString,
  operationScopePredicateSql,
  rawRecordSelectFieldsSql,
  rowScopeMetaOf,
  tableRef,
  type AppBuilderRawRecordRow,
} from './app-builder-runtime-sql';

const OPERATION_LABELS: Record<AppBuilderPolicyOperation, string> = {
  read: '读取',
  create: '新增',
  update: '更新',
  archive: '归档',
  export: '导出',
  approve: '审批',
};

export function assertOperationGranted(
  model: Pick<AppBuilderCompiledModel, 'label' | 'policies'>,
  actor: AppBuilderActor,
  operation: AppBuilderPolicyOperation,
): void {
  if (policiesForOperation(model, actor, operation).length === 0) {
    throw new HTTPException(403, {
      message: `当前角色无权${OPERATION_LABELS[operation]}「${model.label}」数据`,
    });
  }
}

export async function loadRawRecordRow(
  tx: DbTransaction,
  ctx: Pick<AppBuilderTransactionContext, 'app'>,
  model: AppBuilderCompiledModel,
  recordId: number,
  input: {
    readonly predicate: SQL;
    readonly lock?: boolean;
    readonly includeArchived?: boolean;
    readonly notFoundMessage?: string;
  },
): Promise<AppBuilderRawRecordRow> {
  const extraWhere: SQL[] = [baseMetadataScopeSql(ctx.app), sql`(${input.predicate})`];
  if (!input.includeArchived) extraWhere.push(sql`"archived_at" IS NULL`);
  const query = buildSelectRecordSql({
    model,
    recordId,
    selectFields: rawRecordSelectFieldsSql(model),
    extraWhere,
    forUpdate: input.lock,
  });
  const rows = await executeRows<AppBuilderRawRecordRow>(tx, query);
  if (!rows[0]) {
    throw new HTTPException(404, { message: input.notFoundMessage ?? '记录不存在或无权访问' });
  }
  return rows[0];
}

async function loadRawRelationRow(
  tx: DbTransaction,
  ctx: Pick<AppBuilderTransactionContext, 'app'>,
  targetModel: AppBuilderCompiledModel,
  targetId: number,
): Promise<{ row: AppBuilderRawRecordRow; archived: boolean } | null> {
  const query = sql`SELECT ${sql.join(
    [
      sql`"id"`,
      sql`"owner_id" AS "__owner_id"`,
      sql`"department_id" AS "__department_id"`,
      sql`"revision"`,
      sql`"created_at"`,
      sql`"updated_at"`,
      sql`"archived_at" IS NOT NULL AS "__archived"`,
    ],
    sql`, `,
  )} FROM ${tableRef(targetModel.tableName)} WHERE "id" = ${targetId} AND ${baseMetadataScopeSql(ctx.app)} LIMIT 1`;
  const rows = await executeRows<AppBuilderRawRecordRow & { __archived: boolean }>(tx, query);
  if (!rows[0]) return null;
  return { row: rows[0], archived: Boolean(rows[0].__archived) };
}

export async function assertRelationTargetAllowed(
  tx: DbTransaction,
  ctx: Pick<AppBuilderTransactionContext, 'app' | 'modelsByKey'>,
  field: AppBuilderCompiledField,
  value: number,
  actor: AppBuilderActor,
  departmentId: number | null,
): Promise<void> {
  if (!field.targetModel) throw new HTTPException(400, { message: `字段「${field.label}」缺少关联目标模型` });
  const targetModel = ctx.modelsByKey.get(field.targetModel);
  if (!targetModel) throw new HTTPException(400, { message: `关联目标模型「${field.targetModel}」不存在` });
  if (policiesForOperation(targetModel, actor, 'read').length === 0) {
    throw new HTTPException(403, { message: `当前角色无权关联模型「${targetModel.label}」的记录` });
  }
  const target = await loadRawRelationRow(tx, ctx, targetModel, value);
  if (!target || target.archived) {
    throw new HTTPException(400, { message: `字段「${field.label}」关联的记录不存在` });
  }
  if (!canOperateOnRow(targetModel, actor, departmentId, 'read', rowScopeMetaOf(target.row))) {
    throw new HTTPException(403, { message: `字段「${field.label}」关联的记录不在当前用户的授权范围内` });
  }
}

export async function validateRelationFilterTargets(
  tx: DbTransaction,
  ctx: AppBuilderTransactionContext,
  filters: readonly AppBuilderParsedFilter[],
): Promise<void> {
  for (const filter of filters) {
    if (filter.field.type !== 'relation') continue;
    if (filter.operator === 'isNull' || filter.operator === 'contains') continue;
    const values = Array.isArray(filter.value) ? filter.value : [filter.value];
    for (const value of values) {
      if (value === null || value === undefined) continue;
      if (typeof value !== 'number') continue;
      await assertRelationTargetAllowed(tx, ctx, filter.field, value, ctx.actor, ctx.departmentId);
    }
  }
}

export function prepareWriteValues(
  model: AppBuilderCompiledModel,
  actor: AppBuilderActor,
  operation: Extract<AppBuilderPolicyOperation, 'create' | 'update'>,
  values: AppBuilderRecordValues,
  departmentId: number | null,
  rowMeta: { ownerId: number; departmentId: number | null },
): Record<string, string | number | boolean | null> {
  const prepared: Record<string, string | number | boolean | null> = {};
  for (const [key, raw] of Object.entries(values)) {
    const field = findCompiledField(model, key);
    if (!field) throw new HTTPException(400, { message: `未知字段「${key}」` });
    const grantedAnywhere = policiesForOperation(model, actor, operation).some((policy) =>
      policy.writeFields.includes(key),
    );
    if (!grantedAnywhere) {
      throw new HTTPException(403, { message: `当前角色无权写入字段「${field.label}」` });
    }
    const coerced = coerceFieldWriteValue(field, raw);
    if (!canWriteFieldOnRow(model, actor, departmentId, operation, key, rowMeta)) {
      throw new HTTPException(403, { message: `当前角色无权在该数据范围内写入字段「${field.label}」` });
    }
    prepared[key] = coerced;
  }
  return prepared;
}

export function assertCreateRequiredFields(
  model: AppBuilderCompiledModel,
  actor: AppBuilderActor,
  departmentId: number | null,
  rowMeta: { ownerId: number; departmentId: number | null },
  prepared: Readonly<Record<string, string | number | boolean | null>>,
): void {
  for (const field of model.fields) {
    if (!field.required) continue;
    const value = prepared[field.key];
    if (value !== undefined && value !== null) continue;
    const canWrite = canWriteFieldOnRow(model, actor, departmentId, 'create', field.key, rowMeta);
    if (!canWrite) {
      throw new HTTPException(403, { message: `当前角色无权写入必填字段「${field.label}」` });
    }
    throw new HTTPException(400, { message: `缺少必填字段「${field.label}」` });
  }
}

export async function validatePreparedRelations(
  tx: DbTransaction,
  ctx: AppBuilderTransactionContext,
  model: AppBuilderCompiledModel,
  prepared: Readonly<Record<string, string | number | boolean | null>>,
  actor: AppBuilderActor,
  departmentId: number | null,
): Promise<void> {
  for (const [key, value] of Object.entries(prepared)) {
    if (value === null) continue;
    const field = findCompiledField(model, key);
    if (!field || field.type !== 'relation') continue;
    await assertRelationTargetAllowed(tx, ctx, field, Number(value), actor, departmentId);
  }
}

interface RecordView {
  readonly row: AppBuilderRawRecordRow;
  readFields: Set<string>;
}

async function maskRelationReadFields(
  tx: DbTransaction,
  ctx: AppBuilderTransactionContext,
  model: AppBuilderCompiledModel,
  views: RecordView[],
): Promise<void> {
  for (const field of model.fields) {
    if (field.type !== 'relation' || !field.targetModel) continue;
    const targetModel = ctx.modelsByKey.get(field.targetModel);
    if (!targetModel) {
      for (const view of views) view.readFields.delete(field.key);
      continue;
    }
    const candidateIds = new Set<number>();
    for (const view of views) {
      if (!view.readFields.has(field.key)) continue;
      const raw = view.row[field.column];
      if (raw !== null && raw !== undefined) candidateIds.add(Number(raw));
    }
    if (candidateIds.size === 0) continue;
    const ids = [...candidateIds];
    const idList = sql.join(
      ids.map((id) => sql`${id}`),
      sql`, `,
    );
    const predicate = operationScopePredicateSql(targetModel, ctx.actor, 'read', ctx.departmentId);
    const query = sql`SELECT "id" FROM ${tableRef(targetModel.tableName)} WHERE "id" IN (${idList}) AND ${baseMetadataScopeSql(ctx.app)} AND "archived_at" IS NULL AND (${predicate})`;
    const visibleRows = await executeRows<{ id: number }>(tx, query);
    const visible = new Set(visibleRows.map((row) => Number(row.id)));
    for (const view of views) {
      if (!view.readFields.has(field.key)) continue;
      const raw = view.row[field.column];
      if (raw === null || raw === undefined) continue;
      if (!visible.has(Number(raw))) view.readFields.delete(field.key);
    }
  }
}

export async function finalizeRecordView(
  tx: DbTransaction,
  ctx: AppBuilderTransactionContext,
  model: AppBuilderCompiledModel,
  row: AppBuilderRawRecordRow,
): Promise<{ record: AppBuilderRecord; existingValues: AppBuilderRecordValues }> {
  const grants = resolveRowGrants(model, ctx.actor, ctx.departmentId, rowScopeMetaOf(row));
  const view: RecordView = { row, readFields: new Set(grants.readFields) };
  await maskRelationReadFields(tx, ctx, model, [view]);
  const mapped = mapRecordRow(model, view.readFields, row);
  return { record: mapped, existingValues: allFieldValues(model, row) };
}

export async function mapRecordRowsWithMasking(
  tx: DbTransaction,
  ctx: AppBuilderTransactionContext,
  model: AppBuilderCompiledModel,
  rows: AppBuilderRawRecordRow[],
): Promise<AppBuilderRecord[]> {
  const views: RecordView[] = rows.map((row) => {
    const grants = resolveRowGrants(model, ctx.actor, ctx.departmentId, rowScopeMetaOf(row));
    return { row, readFields: new Set(grants.readFields) };
  });
  await maskRelationReadFields(tx, ctx, model, views);
  return views.map((view) => mapRecordRow(model, view.readFields, view.row));
}

export function resolveReadableUnion(
  model: AppBuilderCompiledModel,
  actor: AppBuilderActor,
  modelsByKey: ReadonlyMap<string, AppBuilderCompiledModel>,
): Set<string> {
  return resolveEffectiveReadFields(model, actor, modelsByKey);
}

export function assertReservedFieldsUnchanged(
  model: AppBuilderCompiledModel,
  prepared: Readonly<Record<string, string | number | boolean | null>>,
  existingValues: AppBuilderRecordValues,
  modelsByKey?: ReadonlyMap<string, AppBuilderCompiledModel>,
): void {
  const protection = collectAppBuilderActionApprovalProtection(modelsByKey ? [...modelsByKey.values()] : [model]);
  const reservedFields = protection.fields.get(model.key) ?? new Set<string>();
  for (const [key, value] of Object.entries(prepared)) {
    const field = findCompiledField(model, key);
    if (!reservedFields.has(key)) continue;
    const normalize = (raw: string | number | boolean | null | undefined) => {
      if (field?.type === 'decimal' && raw !== null && raw !== undefined) {
        return normalizeDecimalString(raw);
      }
      return raw ?? null;
    };
    if (normalize(existingValues[key]) !== normalize(value)) {
      throw new HTTPException(403, {
        message: `字段「${field?.label ?? key}」需通过审批动作修改，常规更新不允许改动`,
      });
    }
  }
}

export function findAction(model: AppBuilderCompiledModel, actionKey: string): AppBuilderAction {
  const action = model.actions.find((item) => item.key === actionKey);
  if (!action) throw new HTTPException(404, { message: `动作「${actionKey}」不存在` });
  return action;
}
