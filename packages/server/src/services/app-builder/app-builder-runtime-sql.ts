/**
 * 动态模型表的参数化 SQL 构造与行映射。
 *
 * 标识符全部来自编译器生成并再次经白名单校验的名字；用户值一律通过绑定参数进入 SQL。
 * 多角色授权按「命中记录的角色窗口」合并：op 范围是各命中角色策略 scope 的 OR；
 * 每个字段单独计算 scope predicate（不能把不同角色的字段和范围交叉并集）。
 */
import { HTTPException } from 'hono/http-exception';
import { sql, type SQL } from 'drizzle-orm';
import type { AppBuilderPolicy, AppBuilderPolicyOperation, AppBuilderRecordValues } from '@zenith/shared/app-builder';
import type { DbExecutor } from '../../db/types';
import type { AppBuilderCompiledField, AppBuilderCompiledModel } from '../../db/schema/app-builder';
import { formatDateTime } from '../../lib/datetime';
import { getPgConstraintName, getPgErrorCode, PG_ERROR_CODES } from '../../lib/db-errors';
import { keywordCondition } from '../../lib/where-helpers';
import {
  APP_BUILDER_RUNTIME_SCHEMA,
  appBuilderFieldCheckConstraintName,
  appBuilderFieldForeignKeyName,
  appBuilderFieldUniqueConstraintName,
  assertSafePhysicalColumnName,
  assertSafePhysicalTableName,
} from './app-builder-compiler';
import {
  policiesForField,
  policiesForOperation,
  resolveRowGrants,
  type AppBuilderActor,
  type AppBuilderParsedFilter,
  type AppBuilderRecordSort,
} from './app-builder-authorization';

export function tableRef(tableName: string): SQL {
  return sql`${sql.identifier(APP_BUILDER_RUNTIME_SCHEMA)}.${sql.identifier(assertSafePhysicalTableName(tableName))}`;
}

export function columnRef(columnName: string): SQL {
  return sql`${sql.identifier(assertSafePhysicalColumnName(columnName))}`;
}

/** 供阶段 4 按模型构造子查询使用的合格表引用。 */
export function buildModelQualifiedTableSql(model: Pick<AppBuilderCompiledModel, 'tableName'>): SQL {
  return tableRef(model.tableName);
}

export function writeValueSql(field: AppBuilderCompiledField, value: string | number | boolean | null): SQL {
  if (value === null) return sql`NULL`;
  switch (field.type) {
    case 'text':
    case 'enum':
      return sql`${value}::text`;
    case 'integer':
    case 'relation':
      return sql`${value}::integer`;
    case 'decimal':
      return sql`${value}::numeric`;
    case 'boolean':
      return sql`${value}::boolean`;
    case 'date':
      return sql`${value}::date`;
    default:
      throw new HTTPException(400, { message: `不支持的字段类型：${String(field.type)}` });
  }
}

function scopeColumn(alias: string | undefined, column: string): SQL {
  if (!alias) return sql`${sql.identifier(column)}`;
  if (!/^[a-z][a-z0-9_]*$/.test(alias)) throw new Error(`非法表别名：${alias}`);
  return sql`${sql.identifier(alias)}.${sql.identifier(column)}`;
}

function scopePredicateSql(
  scope: AppBuilderPolicy['scope'],
  actor: AppBuilderActor,
  departmentId: number | null,
  alias?: string,
): SQL {
  if (scope === 'all') return sql`TRUE`;
  if (scope === 'own') return sql`${scopeColumn(alias, 'owner_id')} = ${actor.userId}`;
  if (departmentId === null) return sql`FALSE`;
  return sql`${scopeColumn(alias, 'department_id')} = ${departmentId}`;
}

function orSql(predicates: readonly SQL[]): SQL {
  if (predicates.length === 0) return sql`FALSE`;
  if (predicates.length === 1) return predicates[0];
  return sql`(${sql.join([...predicates], sql` OR `)})`;
}

/** 操作的行范围：各命中角色策略 scope 的 OR；无策略命中时为 FALSE。 */
export function operationScopePredicateSql(
  model: Pick<AppBuilderCompiledModel, 'policies'>,
  actor: AppBuilderActor,
  operation: AppBuilderPolicyOperation,
  departmentId: number | null,
  alias?: string,
): SQL {
  const policies = policiesForOperation(model, actor, operation);
  return orSql(policies.map((policy) => scopePredicateSql(policy.scope, actor, departmentId, alias)));
}

/** 某字段在指定操作上的行范围：只取同时授予该字段的策略，按字段单独计算。 */
export function fieldScopePredicateSql(
  model: Pick<AppBuilderCompiledModel, 'policies'>,
  actor: AppBuilderActor,
  operation: AppBuilderPolicyOperation,
  fieldKey: string,
  departmentId: number | null,
  alias?: string,
): SQL {
  const policies = policiesForField(model, actor, operation, fieldKey);
  return orSql(policies.map((policy) => scopePredicateSql(policy.scope, actor, departmentId, alias)));
}

export function baseMetadataScopeSql(app: { id: number; tenantId: number | null }): SQL {
  return sql`"app_id" = ${app.id} AND "tenant_id" IS NOT DISTINCT FROM CAST(${app.tenantId} AS integer)`;
}

function relationTargetVisibleSql(input: {
  readonly sourceModel: AppBuilderCompiledModel;
  readonly modelsByKey: ReadonlyMap<string, AppBuilderCompiledModel>;
  readonly actor: AppBuilderActor;
  readonly departmentId: number | null;
  readonly field: AppBuilderCompiledField;
}): SQL | null {
  if (input.field.type !== 'relation' || !input.field.targetModel) return null;
  const target = input.modelsByKey.get(input.field.targetModel);
  if (!target) return sql`FALSE`;
  const targetAlias = 'ab_rel_target';
  const targetId = sql`${sql.identifier(targetAlias)}.${sql.identifier('id')}`;
  const targetApp = sql`${sql.identifier(targetAlias)}.${sql.identifier('app_id')}`;
  const targetTenant = sql`${sql.identifier(targetAlias)}.${sql.identifier('tenant_id')}`;
  const targetArchived = sql`${sql.identifier(targetAlias)}.${sql.identifier('archived_at')}`;
  const sourceTable = sql.identifier(assertSafePhysicalTableName(input.sourceModel.tableName));
  const sourceField = sql`${sourceTable}.${sql.identifier(assertSafePhysicalColumnName(input.field.column))}`;
  const sourceApp = sql`${sourceTable}.${sql.identifier('app_id')}`;
  const sourceTenant = sql`${sourceTable}.${sql.identifier('tenant_id')}`;
  const targetRead = operationScopePredicateSql(target, input.actor, 'read', input.departmentId, targetAlias);
  return sql`EXISTS (SELECT 1 FROM ${tableRef(target.tableName)} AS ${sql.identifier(targetAlias)} WHERE ${targetId} = ${sourceField} AND ${targetApp} = ${sourceApp} AND ${targetTenant} IS NOT DISTINCT FROM ${sourceTenant} AND ${targetArchived} IS NULL AND (${targetRead}))`;
}

/**
 * 读字段的有效行范围 predicate：角色字段范围 AND（关联字段）目标记录在目标模型上可读。
 * `modelsByKey` 提供目标模型；非关联字段不需要。
 */
export function effectiveReadFieldPredicateSql(input: {
  readonly model: AppBuilderCompiledModel;
  readonly modelsByKey: ReadonlyMap<string, AppBuilderCompiledModel>;
  readonly actor: AppBuilderActor;
  readonly departmentId: number | null;
  readonly fieldKey: string;
}): SQL {
  const field = input.model.fields.find((item) => item.key === input.fieldKey);
  if (!field) return sql`FALSE`;
  const base = fieldScopePredicateSql(input.model, input.actor, 'read', input.fieldKey, input.departmentId);
  const relation = relationTargetVisibleSql({
    sourceModel: input.model,
    modelsByKey: input.modelsByKey,
    actor: input.actor,
    departmentId: input.departmentId,
    field,
  });
  return relation ? sql`(${base}) AND (${relation})` : base;
}

export interface AppBuilderModelAclInput {
  readonly app: { readonly id: number; readonly tenantId: number | null };
  readonly model: Pick<AppBuilderCompiledModel, 'tableName' | 'policies'>;
  readonly actor: AppBuilderActor;
  readonly departmentId: number | null;
  readonly operations: readonly AppBuilderPolicyOperation[];
  readonly includeArchived?: boolean;
}

/**
 * 阶段 4 下推审批 / 审计列表可见性用的行级 ACL predicate（不含字段裁剪）：
 * `record_id IN (SELECT "id" FROM <qualified table> WHERE <predicate>)`。
 */
export function buildModelAclPredicateSql(input: AppBuilderModelAclInput): SQL {
  const conditions: SQL[] = [baseMetadataScopeSql(input.app)];
  if (!input.includeArchived) conditions.push(sql`"archived_at" IS NULL`);
  const operationPredicates = input.operations.map((operation) =>
    operationScopePredicateSql(input.model, input.actor, operation, input.departmentId),
  );
  conditions.push(orSql(operationPredicates));
  return sql`${sql.join(conditions, sql` AND `)}`;
}

/** 阶段 4 常用形态：同时得到合格表引用与 ACL predicate。 */
export function buildModelAclSql(input: AppBuilderModelAclInput): { table: SQL; predicate: SQL } {
  return { table: buildModelQualifiedTableSql(input.model), predicate: buildModelAclPredicateSql(input) };
}

export interface AppBuilderRawRecordRow {
  id: number;
  revision: number;
  created_at: Date | string;
  updated_at: Date | string;
  __owner_id: number;
  __department_id: number | null;
  [column: string]: unknown;
}

export function rowScopeMetaOf(row: Pick<AppBuilderRawRecordRow, '__owner_id' | '__department_id'>): {
  ownerId: number;
  departmentId: number | null;
} {
  return {
    ownerId: Number(row.__owner_id),
    departmentId:
      row.__department_id === null || row.__department_id === undefined ? null : Number(row.__department_id),
  };
}

function readValueExpression(field: AppBuilderCompiledField): SQL {
  const column = columnRef(field.column);
  if (field.type === 'text' || field.type === 'enum' || field.type === 'decimal' || field.type === 'date') {
    return sql`${column}::text`;
  }
  return column;
}

function metadataSelectSql(): SQL[] {
  return [
    sql`"id"`,
    sql`"revision"`,
    sql`"created_at"`,
    sql`"updated_at"`,
    sql`"owner_id" AS "__owner_id"`,
    sql`"department_id" AS "__department_id"`,
  ];
}

/** 内部读取（用于权限判定 / 写入前值比对），返回全部物理列。 */
export function rawRecordSelectFieldsSql(model: AppBuilderCompiledModel): SQL {
  const columns: SQL[] = [
    ...metadataSelectSql(),
    ...model.fields.map((field) => sql`${readValueExpression(field)} AS ${sql.identifier(field.column)}`),
  ];
  return sql.join(columns, sql`, `);
}

/**
 * 对外投影：每个字段套 `CASE WHEN 字段级角色窗口 THEN 值 ELSE NULL END`，
 * 即使调用方误用行数据，不在角色窗口内的字段值也不会从数据库投影出来。
 */
export function maskedRecordSelectFieldsSql(
  model: AppBuilderCompiledModel,
  actor: AppBuilderActor,
  departmentId: number | null,
  options: {
    readonly modelsByKey?: ReadonlyMap<string, AppBuilderCompiledModel>;
    readonly includeRelationPredicate?: boolean;
  } = {},
): SQL {
  const columns: SQL[] = [...metadataSelectSql()];
  for (const field of model.fields) {
    // 对外响应统一按 read 字段权限投影；写操作返回同样只暴露 actor 在该行可读的字段。
    const predicate =
      options.includeRelationPredicate && options.modelsByKey
        ? effectiveReadFieldPredicateSql({
            model,
            modelsByKey: options.modelsByKey,
            actor,
            departmentId,
            fieldKey: field.key,
          })
        : fieldScopePredicateSql(model, actor, 'read', field.key, departmentId);
    columns.push(
      sql`CASE WHEN ${predicate} THEN ${readValueExpression(field)} ELSE NULL END AS ${sql.identifier(field.column)}`,
    );
  }
  return sql.join(columns, sql`, `);
}

function scalarToText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  return '';
}

export function normalizeDecimalString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = scalarToText(value).trim();
  if (!text.includes('.')) return text === '-0' ? '0' : text;
  const stripped = text.replace(/0+$/, '').replace(/\.$/, '');
  return stripped === '-0' || stripped === '' ? '0' : stripped;
}

export function readFieldValue(field: AppBuilderCompiledField, raw: unknown): string | number | boolean | null {
  if (raw === null || raw === undefined) return null;
  switch (field.type) {
    case 'boolean':
      return Boolean(raw);
    case 'integer':
    case 'relation':
      return Number(raw);
    case 'decimal':
      return normalizeDecimalString(raw);
    default:
      return scalarToText(raw);
  }
}

export function mapRecordRow(
  model: AppBuilderCompiledModel,
  allowedReadFields: ReadonlySet<string>,
  row: AppBuilderRawRecordRow,
) {
  const values: AppBuilderRecordValues = {};
  for (const field of model.fields) {
    if (!allowedReadFields.has(field.key)) continue;
    values[field.key] = readFieldValue(field, row[field.column]);
  }
  return {
    id: Number(row.id),
    revision: Number(row.revision),
    values,
    createdAt: formatDateTime(row.created_at),
    updatedAt: formatDateTime(row.updated_at),
  };
}

export function mapRecordRowForActor(
  model: AppBuilderCompiledModel,
  actor: AppBuilderActor,
  departmentId: number | null,
  row: AppBuilderRawRecordRow,
) {
  const grants = resolveRowGrants(model, actor, departmentId, rowScopeMetaOf(row));
  return mapRecordRow(model, grants.readFields, row);
}

/** 事务内从动态表读取所有列（内部权限判断 / 保留字段比对用，不直接返回客户端）。 */
export function allFieldValues(
  model: AppBuilderCompiledModel,
  row: AppBuilderRawRecordRow,
): Record<string, string | number | boolean | null> {
  const values: Record<string, string | number | boolean | null> = {};
  for (const field of model.fields) values[field.key] = readFieldValue(field, row[field.column]);
  return values;
}

export function combineFiltersSql(
  filters: readonly AppBuilderParsedFilter[],
  fieldPredicates: ReadonlyMap<string, SQL>,
): SQL | undefined {
  const conditions: SQL[] = [];
  for (const filter of filters) {
    const predicate = fieldPredicates.get(filter.field.key);
    const condition = filterConditionSql(filter);
    if (!condition) continue;
    conditions.push(predicate ? sql`(${predicate}) AND (${condition})` : condition);
  }
  if (conditions.length === 0) return undefined;
  return conditions.length === 1 ? conditions[0] : sql`(${sql.join(conditions, sql` AND `)})`;
}

function filterConditionSql(filter: AppBuilderParsedFilter): SQL | undefined {
  const column = columnRef(filter.field.column);
  const compareValue = (value: string | number | boolean) => writeValueSql(filter.field, value);
  switch (filter.operator) {
    case 'eq':
      if (filter.value === null) return sql`${column} IS NULL`;
      return sql`${column} = ${compareValue(filter.value as string | number | boolean)}`;
    case 'ne':
      if (filter.value === null) return sql`${column} IS NOT NULL`;
      return sql`${column} <> ${compareValue(filter.value as string | number | boolean)}`;
    case 'gt':
      return sql`${column} > ${compareValue(filter.value as string | number | boolean)}`;
    case 'gte':
      return sql`${column} >= ${compareValue(filter.value as string | number | boolean)}`;
    case 'lt':
      return sql`${column} < ${compareValue(filter.value as string | number | boolean)}`;
    case 'lte':
      return sql`${column} <= ${compareValue(filter.value as string | number | boolean)}`;
    case 'contains':
      return keywordCondition(String(filter.value), [sql`${column}::text`], 'ilike');
    case 'in': {
      const values = Array.isArray(filter.value) ? filter.value : [];
      const nonNull = values.filter((value) => value !== null);
      const clauses: SQL[] = [];
      if (nonNull.length > 0) {
        const list = sql.join(
          nonNull.map((value) => compareValue(value as string | number | boolean)),
          sql`, `,
        );
        clauses.push(sql`${column} IN (${list})`);
      }
      if (values.some((value) => value === null)) clauses.push(sql`${column} IS NULL`);
      if (clauses.length === 0) return sql`FALSE`;
      return clauses.length === 1 ? clauses[0] : sql`(${sql.join(clauses, sql` OR `)})`;
    }
    case 'isNull':
      return filter.value ? sql`${column} IS NULL` : sql`${column} IS NOT NULL`;
    default:
      throw new HTTPException(400, { message: '不支持的筛选操作' });
  }
}

function searchConditionSql(input: {
  search: string | undefined;
  model: AppBuilderCompiledModel;
  modelsByKey: ReadonlyMap<string, AppBuilderCompiledModel>;
  actor: AppBuilderActor;
  departmentId: number | null;
}): SQL | undefined {
  const keyword = input.search?.trim();
  if (!keyword) return undefined;
  const clauses: SQL[] = [];
  for (const field of input.model.fields) {
    if (policiesForField(input.model, input.actor, 'read', field.key).length === 0) continue;
    const matched = keywordCondition(keyword, [sql`${columnRef(field.column)}::text`], 'ilike');
    if (!matched) continue;
    const fieldPredicate = effectiveReadFieldPredicateSql({
      model: input.model,
      modelsByKey: input.modelsByKey,
      actor: input.actor,
      departmentId: input.departmentId,
      fieldKey: field.key,
    });
    clauses.push(sql`((${fieldPredicate}) AND (${matched}))`);
  }
  if (clauses.length === 0) return sql`FALSE`;
  return clauses.length === 1 ? clauses[0] : sql`(${sql.join(clauses, sql` OR `)})`;
}

export interface RecordWhereInput {
  readonly app: { id: number; tenantId: number | null };
  readonly model: AppBuilderCompiledModel;
  readonly modelsByKey: ReadonlyMap<string, AppBuilderCompiledModel>;
  readonly actor: AppBuilderActor;
  readonly departmentId: number | null;
  readonly filters: readonly AppBuilderParsedFilter[];
  readonly search?: string;
  readonly includeArchived?: boolean;
}

export function buildRecordWhereSql(input: RecordWhereInput): SQL {
  const conditions: SQL[] = [baseMetadataScopeSql(input.app)];
  if (!input.includeArchived) conditions.push(sql`"archived_at" IS NULL`);
  conditions.push(operationScopePredicateSql(input.model, input.actor, 'read', input.departmentId));
  const fieldPredicates = new Map<string, SQL>();
  for (const filter of input.filters) {
    if (fieldPredicates.has(filter.field.key)) continue;
    fieldPredicates.set(
      filter.field.key,
      effectiveReadFieldPredicateSql({
        model: input.model,
        modelsByKey: input.modelsByKey,
        actor: input.actor,
        departmentId: input.departmentId,
        fieldKey: filter.field.key,
      }),
    );
  }
  const filters = combineFiltersSql(input.filters, fieldPredicates);
  if (filters) conditions.push(filters);
  const search = searchConditionSql({
    search: input.search,
    model: input.model,
    modelsByKey: input.modelsByKey,
    actor: input.actor,
    departmentId: input.departmentId,
  });
  if (search) conditions.push(search);
  return sql`${sql.join(conditions, sql` AND `)}`;
}

export function buildOrderBySql(
  sort: AppBuilderRecordSort,
  model: AppBuilderCompiledModel,
  modelsByKey: ReadonlyMap<string, AppBuilderCompiledModel>,
  actor: AppBuilderActor,
  departmentId: number | null,
): SQL {
  const direction = sort.direction === 'desc' ? sql`DESC` : sql`ASC`;
  if (!sort.fieldKey || !sort.column) {
    return sql`"id" ${direction}, "id" DESC`;
  }
  const predicate = effectiveReadFieldPredicateSql({
    model,
    modelsByKey,
    actor,
    departmentId,
    fieldKey: sort.fieldKey,
  });
  const value = sql`CASE WHEN ${predicate} THEN ${columnRef(sort.column)} ELSE NULL END`;
  return sql`${value} ${direction} NULLS LAST, "id" DESC`;
}

export function buildInsertRecordSql(input: {
  readonly model: AppBuilderCompiledModel;
  readonly app: { id: number; tenantId: number | null };
  readonly actor: AppBuilderActor;
  readonly actorId: number;
  readonly departmentId: number | null;
  readonly values: Readonly<Record<string, string | number | boolean | null>>;
}): SQL {
  const columns: SQL[] = [
    sql`"tenant_id"`,
    sql`"app_id"`,
    sql`"revision"`,
    sql`"owner_id"`,
    sql`"department_id"`,
    sql`"created_by"`,
    sql`"updated_by"`,
  ];
  const values: SQL[] = [
    sql`CAST(${input.app.tenantId} AS integer)`,
    sql`${input.app.id}`,
    sql`1`,
    sql`${input.actorId}`,
    input.departmentId === null ? sql`NULL` : sql`${input.departmentId}`,
    sql`${input.actorId}`,
    sql`${input.actorId}`,
  ];
  for (const field of input.model.fields) {
    if (!Object.hasOwn(input.values, field.key)) continue;
    columns.push(columnRef(field.column));
    values.push(writeValueSql(field, input.values[field.key] ?? null));
  }
  return sql`INSERT INTO ${tableRef(input.model.tableName)} (${sql.join(columns, sql`, `)}) VALUES (${sql.join(values, sql`, `)}) RETURNING ${maskedRecordSelectFieldsSql(input.model, input.actor, input.departmentId)}`;
}

export function buildUpdateRecordSql(input: {
  readonly model: AppBuilderCompiledModel;
  readonly app: { id: number; tenantId: number | null };
  readonly actor: AppBuilderActor;
  readonly actorId: number;
  readonly departmentId: number | null;
  readonly recordId: number;
  readonly expectedRevision: number;
  readonly values: Readonly<Record<string, string | number | boolean | null>>;
  readonly extraAssignments?: readonly SQL[];
  readonly scopePredicate: SQL;
}): SQL {
  const assignments: SQL[] = [];
  for (const field of input.model.fields) {
    if (!Object.hasOwn(input.values, field.key)) continue;
    assignments.push(sql`${columnRef(field.column)} = ${writeValueSql(field, input.values[field.key] ?? null)}`);
  }
  assignments.push(sql`"revision" = "revision" + 1`);
  assignments.push(sql`"updated_by" = ${input.actorId}`);
  assignments.push(sql`"updated_at" = now()`);
  if (input.extraAssignments) assignments.push(...input.extraAssignments);
  const where: SQL[] = [
    sql`"id" = ${input.recordId}`,
    baseMetadataScopeSql(input.app),
    sql`"revision" = ${input.expectedRevision}`,
    sql`"archived_at" IS NULL`,
    sql`(${input.scopePredicate})`,
  ];
  return sql`UPDATE ${tableRef(input.model.tableName)} SET ${sql.join(assignments, sql`, `)} WHERE ${sql.join(where, sql` AND `)} RETURNING ${maskedRecordSelectFieldsSql(input.model, input.actor, input.departmentId)}`;
}

export function buildSelectRecordSql(input: {
  readonly model: AppBuilderCompiledModel;
  readonly recordId: number;
  readonly selectFields: SQL;
  readonly extraWhere?: readonly SQL[];
  readonly forUpdate?: boolean;
}): SQL {
  const where: SQL[] = [sql`"id" = ${input.recordId}`, ...(input.extraWhere ?? [])];
  return sql`SELECT ${input.selectFields} FROM ${tableRef(input.model.tableName)} WHERE ${sql.join(where, sql` AND `)}${input.forUpdate ? sql` FOR UPDATE` : sql``}`;
}

export async function executeRows<T>(executor: DbExecutor, query: SQL): Promise<T[]> {
  const rows = await executor.execute(query);
  return rows as unknown as T[];
}

export async function dynamicTableExists(executor: DbExecutor, tableName: string): Promise<boolean> {
  const qualified = `${APP_BUILDER_RUNTIME_SCHEMA}.${assertSafePhysicalTableName(tableName)}`;
  const rows = await executeRows<{ exists: boolean }>(
    executor,
    sql`SELECT to_regclass(${qualified}) IS NOT NULL AS exists`,
  );
  return Boolean(rows[0]?.exists);
}

export async function countDynamicModelRows(executor: DbExecutor, model: AppBuilderCompiledModel): Promise<number> {
  const rows = await executeRows<{ total: number }>(
    executor,
    sql`SELECT count(*)::int AS total FROM ${tableRef(model.tableName)}`,
  );
  return Number(rows[0]?.total ?? 0);
}

/** 把 PostgreSQL 约束错误映射为对用户友好的 HTTPException；未知错误原样抛出由全局处理。 */
export function throwAppBuilderPgError(error: unknown, model?: AppBuilderCompiledModel): never {
  const code = getPgErrorCode(error);
  if (code === PG_ERROR_CODES.uniqueViolation) {
    const constraint = getPgConstraintName(error);
    if (model && constraint) {
      for (const field of model.fields) {
        if (!field.unique) continue;
        if (constraint === appBuilderFieldUniqueConstraintName(model.tableName, field.key)) {
          throw new HTTPException(400, { message: `字段「${field.label}」的值已存在` });
        }
      }
    }
    throw new HTTPException(400, { message: '记录唯一值已存在，请检查唯一字段' });
  }
  if (code === PG_ERROR_CODES.foreignKeyViolation || code === PG_ERROR_CODES.restrictViolation) {
    const constraint = getPgConstraintName(error);
    if (model && constraint) {
      for (const field of model.fields) {
        if (field.type !== 'relation') continue;
        if (constraint === appBuilderFieldForeignKeyName(model.tableName, field.key)) {
          throw new HTTPException(400, { message: `字段「${field.label}」关联的记录不存在` });
        }
      }
    }
    throw new HTTPException(400, { message: '关联的记录不存在或仍被引用' });
  }
  if (code === '23514') {
    const constraint = getPgConstraintName(error);
    if (model && constraint) {
      for (const field of model.fields) {
        if (constraint === appBuilderFieldCheckConstraintName(model.tableName, field.key)) {
          throw new HTTPException(400, { message: `字段「${field.label}」取值不在允许范围内` });
        }
      }
    }
    throw new HTTPException(400, { message: '字段值不符合数据约束' });
  }
  if (code === '23502') {
    throw new HTTPException(400, { message: '缺少必填字段或必填值为空' });
  }
  if (code === '22P02' || code === '22003' || code === '22001' || code === '22007' || code === '22008') {
    throw new HTTPException(400, { message: '字段值格式或范围不正确' });
  }
  if (code === '42P01') {
    throw new HTTPException(409, { message: '应用运行时数据表尚未就绪，请重新发布应用' });
  }
  if (code === '42P07') {
    throw new HTTPException(409, { message: '应用运行时数据表已存在，请检查发布冲突' });
  }
  throw error;
}
