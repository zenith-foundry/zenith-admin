/**
 * 应用搭建平台运行时授权（纯函数部分）。
 *
 * - 角色绑定：按 `actor.roles` 顺序取第一个在模型 `policies` 中有策略的角色（first binding）；
 * - 字段白名单：读取字段取策略 `readFields`，写入字段取 `writeFields`；关联字段还要求目标模型对
 *   当前 actor 存在可读策略，避免通过关联字段绕过目标模型授权；
 * - 审批字段：被 `approval=true` 的 update 动作覆盖的字段只能经审批流修改；
 * - 值校验与筛选解析全部在纯函数中完成，SQL 生成阶段只接收已校验的字段与参数化值。
 */
import { HTTPException } from 'hono/http-exception';
import type {
  AppBuilderField,
  AppBuilderFieldType,
  AppBuilderPolicy,
  AppBuilderPolicyOperation,
  AppBuilderRecordValues,
} from '@zenith/shared/app-builder';
import { APP_BUILDER_LIMITS } from '@zenith/shared/app-builder';
import type { JwtPayload } from '../../middleware/auth';
import type { AppBuilderCompiledField, AppBuilderCompiledModel } from '../../db/schema/app-builder';

export interface AppBuilderActor {
  readonly userId: number;
  readonly roles: readonly string[];
  /** 懒加载：仅 department 范围策略需要；未提供时由事务内查询当前用户部门补齐。 */
  departmentId?: number | null;
}

type PolicyRoleActor = { readonly roles: readonly string[]; readonly userId?: number };

export function actorFromUser(user: Pick<JwtPayload, 'userId' | 'roles'>): AppBuilderActor {
  return { userId: user.userId, roles: Array.isArray(user.roles) ? user.roles : [] };
}

export function normalizeActor(
  actor: AppBuilderActor | undefined,
  fallback: () => { userId: number; roles: readonly string[] },
): AppBuilderActor {
  if (actor) return { ...actor, roles: [...actor.roles] };
  const user = fallback();
  return { userId: user.userId, roles: [...user.roles] };
}

/**
 * 返回 actor 命中的全部角色策略（按 actor.roles 顺序去重）。
 *
 * 多角色授权必须按「命中记录的角色窗口」合并：同一 op 的范围是各命中角色策略范围的
 * OR；字段权限按字段单独计算（只有包含该字段的策略范围才生效），禁止把所有角色的
 * read/writeFields 与所有 role scope 各自做笛卡尔并集。
 */
export function matchingModelPolicies(
  model: Pick<AppBuilderCompiledModel, 'policies'>,
  actor: PolicyRoleActor,
): AppBuilderPolicy[] {
  const result: AppBuilderPolicy[] = [];
  const seen = new Set<string>();
  for (const role of actor.roles) {
    if (seen.has(role)) continue;
    seen.add(role);
    const policy = model.policies.find((item) => item.role === role);
    if (policy) result.push(policy);
  }
  return result;
}

/** 兼容旧调用：第一条命中角色策略（仅用于需要单一展示策略的场景，不用于合并授权）。 */
export function resolveModelPolicy(
  model: Pick<AppBuilderCompiledModel, 'policies'>,
  actor: PolicyRoleActor,
): AppBuilderPolicy | undefined {
  return matchingModelPolicies(model, actor)[0];
}

export function requireModelPolicy(
  model: Pick<AppBuilderCompiledModel, 'key' | 'label' | 'policies'>,
  actor: PolicyRoleActor,
): AppBuilderPolicy {
  const policy = resolveModelPolicy(model, actor);
  if (!policy) {
    throw new HTTPException(403, { message: `当前角色无权访问模型「${model.label}」` });
  }
  return policy;
}

export interface AppBuilderRowScopeMeta {
  readonly ownerId: number;
  readonly departmentId: number | null;
}

export function scopeMatchesRow(
  scope: AppBuilderPolicy['scope'],
  actor: Pick<AppBuilderActor, 'userId'>,
  actorDepartmentId: number | null,
  row: AppBuilderRowScopeMeta,
): boolean {
  if (scope === 'all') return true;
  if (scope === 'own') return row.ownerId === actor.userId;
  if (actorDepartmentId === null) return false;
  return row.departmentId === actorDepartmentId;
}

/** 命中指定操作的全部角色策略（忽略 scope 是否可满足，scope 在行级别判定）。 */
export function policiesForOperation(
  model: Pick<AppBuilderCompiledModel, 'policies'>,
  actor: PolicyRoleActor,
  operation: AppBuilderPolicyOperation,
): AppBuilderPolicy[] {
  return matchingModelPolicies(model, actor).filter((policy) => hasPolicyOperation(policy, operation));
}

/** 命中指定操作且授予该字段权限的角色策略（读取用 readFields，写入用 writeFields）。 */
export function policiesForField(
  model: Pick<AppBuilderCompiledModel, 'policies'>,
  actor: PolicyRoleActor,
  operation: AppBuilderPolicyOperation,
  fieldKey: string,
): AppBuilderPolicy[] {
  const fieldPolicyKey = operation === 'read' ? 'readFields' : 'writeFields';
  return policiesForOperation(model, actor, operation).filter((policy) => policy[fieldPolicyKey].includes(fieldKey));
}

export interface AppBuilderRowGrants {
  /** 该行是否落在任一 read 策略范围内 */
  readonly visible: boolean;
  /** 对这条具体行可读取的字段 */
  readonly readFields: ReadonlySet<string>;
  readonly operations: ReadonlySet<AppBuilderPolicyOperation>;
}

/** 精确计算某一数据行在 actor 的各角色窗口下的字段 / 操作权限。 */
export function resolveRowGrants(
  model: Pick<AppBuilderCompiledModel, 'policies'>,
  actor: Pick<AppBuilderActor, 'roles' | 'userId'>,
  actorDepartmentId: number | null,
  row: AppBuilderRowScopeMeta,
): AppBuilderRowGrants {
  const matched = matchingModelPolicies(model, actor).filter((policy) =>
    scopeMatchesRow(policy.scope, actor, actorDepartmentId, row),
  );
  const readFields = new Set<string>();
  const operations = new Set<AppBuilderPolicyOperation>();
  for (const policy of matched) {
    for (const operation of policy.operations) operations.add(operation);
    if (hasPolicyOperation(policy, 'read')) {
      for (const fieldKey of policy.readFields) readFields.add(fieldKey);
    }
  }
  return {
    visible: operations.has('read'),
    readFields,
    operations,
  };
}

/** 写入字段在指定数据行上是否可用（字段级 scope + writeFields 必须来自同一条命中角色策略）。 */
export function canWriteFieldOnRow(
  model: Pick<AppBuilderCompiledModel, 'policies'>,
  actor: Pick<AppBuilderActor, 'roles' | 'userId'>,
  actorDepartmentId: number | null,
  operation: Extract<AppBuilderPolicyOperation, 'create' | 'update'>,
  fieldKey: string,
  row: AppBuilderRowScopeMeta,
): boolean {
  return policiesForField(model, actor, operation, fieldKey).some((policy) =>
    scopeMatchesRow(policy.scope, actor, actorDepartmentId, row),
  );
}

export function canReadFieldOnRow(
  model: Pick<AppBuilderCompiledModel, 'policies'>,
  actor: Pick<AppBuilderActor, 'roles' | 'userId'>,
  actorDepartmentId: number | null,
  fieldKey: string,
  row: AppBuilderRowScopeMeta,
): boolean {
  return policiesForField(model, actor, 'read', fieldKey).some((policy) =>
    scopeMatchesRow(policy.scope, actor, actorDepartmentId, row),
  );
}

export function canOperateOnRow(
  model: Pick<AppBuilderCompiledModel, 'policies'>,
  actor: Pick<AppBuilderActor, 'roles' | 'userId'>,
  actorDepartmentId: number | null,
  operation: AppBuilderPolicyOperation,
  row: AppBuilderRowScopeMeta,
): boolean {
  return policiesForOperation(model, actor, operation).some((policy) =>
    scopeMatchesRow(policy.scope, actor, actorDepartmentId, row),
  );
}

const OPERATION_LABELS: Record<AppBuilderPolicyOperation, string> = {
  read: '读取',
  create: '新增',
  update: '更新',
  archive: '归档',
  export: '导出',
  approve: '审批',
};

export function hasPolicyOperation(policy: AppBuilderPolicy, operation: AppBuilderPolicyOperation): boolean {
  return policy.operations.includes(operation);
}

export function requirePolicyOperation(
  model: Pick<AppBuilderCompiledModel, 'label'>,
  policy: AppBuilderPolicy,
  operation: AppBuilderPolicyOperation,
): void {
  if (!hasPolicyOperation(policy, operation)) {
    throw new HTTPException(403, { message: `当前角色无权${OPERATION_LABELS[operation]}「${model.label}」数据` });
  }
}

export function findCompiledField(
  model: Pick<AppBuilderCompiledModel, 'fields'>,
  fieldKey: string,
): AppBuilderCompiledField | undefined {
  return model.fields.find((field) => field.key === fieldKey);
}

/** 当前 actor 在该模型上的有效可读字段（关联字段要求目标模型可读）。 */
export function resolveEffectiveReadFields(
  model: AppBuilderCompiledModel,
  actor: PolicyRoleActor,
  modelsByKey: ReadonlyMap<string, AppBuilderCompiledModel>,
): Set<string> {
  const result = new Set<string>();
  for (const policy of policiesForOperation(model, actor, 'read')) {
    for (const fieldKey of policy.readFields) {
      const field = findCompiledField(model, fieldKey);
      if (!field) continue;
      if (field.type === 'relation') {
        if (!field.targetModel) continue;
        const target = modelsByKey.get(field.targetModel);
        if (!target) continue;
        if (policiesForOperation(target, actor, 'read').length === 0) continue;
      }
      result.add(fieldKey);
    }
  }
  return result;
}

export function resolveEffectiveWriteFields(
  model: Pick<AppBuilderCompiledModel, 'fields' | 'policies'>,
  actor: PolicyRoleActor,
  operation: Extract<AppBuilderPolicyOperation, 'create' | 'update'>,
): Set<string> {
  const fieldKeys = new Set(model.fields.map((field) => field.key));
  const result = new Set<string>();
  for (const policy of policiesForOperation(model, actor, operation)) {
    for (const key of policy.writeFields) if (fieldKeys.has(key)) result.add(key);
  }
  return result;
}

/** 审批更新动作覆盖的字段集合：常规更新路径禁止改动这些字段。 */
export function approvalReservedFieldKeys(model: Pick<AppBuilderCompiledModel, 'actions'>): Set<string> {
  const reserved = new Set<string>();
  for (const action of model.actions) {
    if (action.approval && action.kind === 'update') {
      for (const field of action.fields) reserved.add(field);
    }
  }
  return reserved;
}

function isApprovalReservedUpdateField(model: AppBuilderCompiledModel, fieldKey: string): boolean {
  return model.actions.some(
    (action) => action.approval && action.kind === 'update' && action.fields.includes(fieldKey),
  );
}

export function assertFieldReadable(
  model: Pick<AppBuilderCompiledModel, 'key' | 'label' | 'fields'>,
  fieldKey: string,
  readableFields: ReadonlySet<string>,
  purpose: 'filter' | 'sort' | 'view',
): AppBuilderCompiledField {
  const field = findCompiledField(model, fieldKey);
  if (!field) {
    throw new HTTPException(400, { message: `未知字段「${fieldKey}」` });
  }
  if (!readableFields.has(fieldKey)) {
    const action = purpose === 'filter' ? '筛选' : purpose === 'sort' ? '排序' : '查看';
    throw new HTTPException(403, { message: `当前角色无权按字段「${field.label}」${action}` });
  }
  return field;
}

export function assertFieldWritable(
  model: AppBuilderCompiledModel,
  policy: AppBuilderPolicy,
  fieldKey: string,
): AppBuilderCompiledField {
  const field = findCompiledField(model, fieldKey);
  if (!field) {
    throw new HTTPException(400, { message: `未知字段「${fieldKey}」` });
  }
  if (!policy.writeFields.includes(fieldKey)) {
    throw new HTTPException(403, { message: `当前角色无权写入字段「${field.label}」` });
  }
  return field;
}

/** 任一命中角色策略授予该操作 + 字段写入资格（最终还需按具体数据行校验 scope）。 */
export function assertFieldKnownWritable(
  model: AppBuilderCompiledModel,
  actor: PolicyRoleActor,
  operation: Extract<AppBuilderPolicyOperation, 'create' | 'update'>,
  fieldKey: string,
): AppBuilderCompiledField {
  const field = findCompiledField(model, fieldKey);
  if (!field) {
    throw new HTTPException(400, { message: `未知字段「${fieldKey}」` });
  }
  const granted = policiesForOperation(model, actor, operation).some((policy) => policy.writeFields.includes(fieldKey));
  if (!granted) {
    throw new HTTPException(403, { message: `当前角色无权写入字段「${field.label}」` });
  }
  return field;
}

const INT32_MIN = -2_147_483_648;
const INT32_MAX = 2_147_483_647;
const DECIMAL_RE = /^-?\d{1,18}(?:\.\d{1,6})?$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseInteger(value: unknown, field: AppBuilderField): number {
  if (typeof value === 'number') {
    if (!Number.isInteger(value) || value < INT32_MIN || value > INT32_MAX) {
      throw new HTTPException(400, { message: `字段「${field.label}」必须是 32 位整数` });
    }
    return value;
  }
  if (typeof value === 'string' && /^-?\d+$/.test(value)) {
    const parsed = Number(value);
    if (Number.isInteger(parsed) && parsed >= INT32_MIN && parsed <= INT32_MAX) return parsed;
  }
  throw new HTTPException(400, { message: `字段「${field.label}」必须是 32 位整数` });
}

function parseDecimal(value: unknown, field: AppBuilderField): string {
  let text: string;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new HTTPException(400, { message: `字段「${field.label}」必须是合法小数` });
    text = String(value);
  } else if (typeof value === 'string') {
    text = value.trim();
  } else {
    throw new HTTPException(400, { message: `字段「${field.label}」必须是合法小数` });
  }
  if (!DECIMAL_RE.test(text)) {
    throw new HTTPException(400, {
      message: `字段「${field.label}」必须是最多 18 位整数、6 位小数的十进制数字`,
    });
  }
  return text;
}

function parseDate(value: unknown, field: AppBuilderField): string {
  if (typeof value !== 'string' || !DATE_RE.test(value)) {
    throw new HTTPException(400, { message: `字段「${field.label}」必须是 YYYY-MM-DD 日期` });
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new HTTPException(400, { message: `字段「${field.label}」不是有效日期` });
  }
  return value;
}

/** 校验并规整写入值（record create / update / action）；null 表示清空。 */
export function coerceFieldWriteValue(
  field: AppBuilderCompiledField,
  value: unknown,
): string | number | boolean | null {
  if (value === null) return null;
  switch (field.type) {
    case 'text':
      if (typeof value !== 'string') throw new HTTPException(400, { message: `字段「${field.label}」必须是文本` });
      if (value.includes('\0')) throw new HTTPException(400, { message: `字段「${field.label}」包含非法字符` });
      return value;
    case 'integer':
      return parseInteger(value, field);
    case 'decimal':
      return parseDecimal(value, field);
    case 'boolean':
      if (typeof value !== 'boolean') throw new HTTPException(400, { message: `字段「${field.label}」必须是布尔值` });
      return value;
    case 'date':
      return parseDate(value, field);
    case 'enum': {
      if (typeof value !== 'string') throw new HTTPException(400, { message: `字段「${field.label}」必须是枚举文本` });
      if (!(field.options ?? []).includes(value)) {
        throw new HTTPException(400, { message: `字段「${field.label}」取值不在允许的枚举范围内` });
      }
      return value;
    }
    case 'relation': {
      const relationId = parseInteger(value, field);
      if (relationId <= 0) throw new HTTPException(400, { message: `字段「${field.label}」必须是合法的关联记录 ID` });
      return relationId;
    }
    default:
      throw new HTTPException(400, { message: `不支持的字段类型：${String(field.type)}` });
  }
}

function coerceFilterScalar(
  field: AppBuilderCompiledField,
  value: unknown,
  operator: string,
): string | number | boolean {
  if (operator === 'contains') {
    if (field.type !== 'text' && field.type !== 'enum') {
      throw new HTTPException(400, { message: `字段「${field.label}」不支持包含匹配` });
    }
    if (typeof value !== 'string') throw new HTTPException(400, { message: `筛选字段「${field.label}」必须是文本` });
    return value;
  }
  if (field.type === 'boolean' || field.type === 'text' || field.type === 'enum' || field.type === 'date') {
    if (field.type === 'boolean') {
      if (typeof value !== 'boolean')
        throw new HTTPException(400, { message: `筛选字段「${field.label}」必须是布尔值` });
      return value;
    }
    return coerceFieldWriteValue(field, value) as string;
  }
  if (field.type === 'integer' || field.type === 'relation') return parseInteger(value, field);
  if (field.type === 'decimal') return parseDecimal(value, field);
  throw new HTTPException(400, { message: `字段「${field.label}」不支持筛选` });
}

export type AppBuilderFilterOperator = 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte' | 'contains' | 'in' | 'isNull';

export type AppBuilderFilterScalar = string | number | boolean;

export interface AppBuilderParsedFilter {
  readonly field: AppBuilderCompiledField;
  readonly operator: AppBuilderFilterOperator;
  readonly value?: AppBuilderFilterScalar | AppBuilderFilterScalar[] | null;
}

const FILTER_OPERATORS: readonly AppBuilderFilterOperator[] = [
  'eq',
  'ne',
  'gt',
  'gte',
  'lt',
  'lte',
  'contains',
  'in',
  'isNull',
];

const ORDERED_OPERATORS: readonly AppBuilderFilterOperator[] = ['gt', 'gte', 'lt', 'lte'];

function parseFilterEntry(
  model: AppBuilderCompiledModel,
  readableFields: ReadonlySet<string>,
  fieldKey: string,
  rawValue: unknown,
): AppBuilderParsedFilter[] {
  const field = assertFieldReadable(model, fieldKey, readableFields, 'filter');
  if (rawValue === null) return [{ field, operator: 'eq', value: null }];
  if (Array.isArray(rawValue)) {
    const values: AppBuilderFilterScalar[] = rawValue.map((item) => coerceFilterScalar(field, item, 'eq'));
    return [{ field, operator: 'in', value: values }];
  }
  if (isPlainObject(rawValue)) {
    const entries = Object.entries(rawValue);
    if (entries.length === 0) {
      throw new HTTPException(400, { message: `筛选字段「${field.label}」缺少筛选条件` });
    }
    const filters: AppBuilderParsedFilter[] = [];
    for (const [operator, value] of entries) {
      if (!FILTER_OPERATORS.includes(operator as AppBuilderFilterOperator)) {
        throw new HTTPException(400, { message: `不支持的筛选操作「${operator}」` });
      }
      if (operator === 'isNull') {
        if (typeof value !== 'boolean') throw new HTTPException(400, { message: 'isNull 筛选值必须是布尔值' });
        filters.push({ field, operator: 'isNull', value });
        continue;
      }
      if (operator === 'in') {
        if (!Array.isArray(value)) throw new HTTPException(400, { message: 'in 筛选值必须是数组' });
        const inValues: AppBuilderFilterScalar[] = value.map((item) => coerceFilterScalar(field, item, 'eq'));
        filters.push({ field, operator: 'in', value: inValues });
        continue;
      }
      if (ORDERED_OPERATORS.includes(operator as AppBuilderFilterOperator)) {
        if (field.type === 'boolean') {
          throw new HTTPException(400, { message: `字段「${field.label}」不支持范围筛选` });
        }
      }
      if (operator === 'eq' || operator === 'ne') {
        if (value === null) {
          filters.push({ field, operator, value: null });
          continue;
        }
      }
      filters.push({
        field,
        operator: operator as AppBuilderFilterOperator,
        value: coerceFilterScalar(field, value, operator),
      });
    }
    return filters;
  }
  return [{ field, operator: 'eq', value: coerceFilterScalar(field, rawValue, 'eq') }];
}

/** 解析 GET 查询里的 filters JSON 字符串；未知字段 400，不可读字段 403。 */
export function parseRecordFilters(
  raw: string | undefined,
  model: AppBuilderCompiledModel,
  readableFields: ReadonlySet<string>,
): AppBuilderParsedFilter[] {
  if (!raw || raw.trim() === '') return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new HTTPException(400, { message: '筛选条件必须是合法的 JSON 对象' });
  }
  if (!isPlainObject(parsed)) {
    throw new HTTPException(400, { message: '筛选条件必须是 JSON 对象' });
  }
  const filters: AppBuilderParsedFilter[] = [];
  for (const [fieldKey, value] of Object.entries(parsed)) {
    filters.push(...parseFilterEntry(model, readableFields, fieldKey, value));
  }
  return filters;
}

export interface AppBuilderRecordSort {
  readonly fieldKey: string | null;
  readonly column: string | null;
  readonly direction: 'asc' | 'desc';
}

export function resolveRecordSort(
  input: { readonly sortField?: string; readonly sortDirection?: 'asc' | 'desc' | undefined },
  model: AppBuilderCompiledModel,
  readableFields: ReadonlySet<string>,
): AppBuilderRecordSort {
  if (input.sortField) {
    if (input.sortField === 'id' && !findCompiledField(model, 'id')) {
      return { fieldKey: null, column: 'id', direction: input.sortDirection ?? 'asc' };
    }
    const field = assertFieldReadable(model, input.sortField, readableFields, 'sort');
    return {
      fieldKey: input.sortField,
      column: field.column,
      direction: input.sortDirection ?? 'asc',
    };
  }
  const defaultView = model.views[0];
  if (defaultView?.sort) {
    const field = findCompiledField(model, defaultView.sort.field);
    if (field && readableFields.has(field.key)) {
      return {
        fieldKey: field.key,
        column: field.column,
        direction: input.sortDirection ?? defaultView.sort.direction,
      };
    }
  }
  return { fieldKey: null, column: 'id', direction: input.sortDirection ?? 'desc' };
}

/** 校验未知 / 不可写字段并规整 values（不检查必填与审批保留字段）。 */
export function prepareRecordWriteValues(
  model: AppBuilderCompiledModel,
  policy: AppBuilderPolicy,
  values: AppBuilderRecordValues,
): Partial<Record<string, string | number | boolean | null>> {
  const prepared: Record<string, string | number | boolean | null> = {};
  for (const [key, rawValue] of Object.entries(values)) {
    const field = assertFieldWritable(model, policy, key);
    prepared[key] = coerceFieldWriteValue(field, rawValue);
  }
  if (Object.keys(prepared).length > APP_BUILDER_LIMITS.fieldsPerModel) {
    throw new HTTPException(400, { message: '提交字段数量超出限制' });
  }
  return prepared;
}

/** 常规 update 路径（含非审批 update 动作）拒绝改动审批动作保留字段。 */
export function assertNoReservedApprovalChanges(
  model: AppBuilderCompiledModel,
  preparedValues: Partial<Record<string, string | number | boolean | null>>,
  existingValues: Readonly<Record<string, string | number | boolean | null>>,
): void {
  for (const [key, value] of Object.entries(preparedValues)) {
    if (!isApprovalReservedUpdateField(model, key)) continue;
    const field = findCompiledField(model, key);
    if ((existingValues[key] ?? null) !== (value ?? null)) {
      throw new HTTPException(403, {
        message: `字段「${field?.label ?? key}」需通过审批动作修改，常规更新不允许改动`,
      });
    }
  }
}

export function isReservedApprovalUpdateField(model: AppBuilderCompiledModel, fieldKey: string): boolean {
  return isApprovalReservedUpdateField(model, fieldKey);
}

export type { AppBuilderField, AppBuilderFieldType };
