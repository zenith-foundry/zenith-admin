/**
 * 应用搭建平台的受控编译器。
 *
 * 安全边界：
 * - 全部物理标识（schema / 表 / 列 / 约束 / 索引 / 策略名）都由本模块根据共享定义生成，
 *   只接受共享 `APP_BUILDER_KEY_PATTERN` 白名单内的键，绝不把用户输入直接拼进 SQL；
 * - 枚举选项只作为转义后的字符串字面量进入 CHECK 约束（DDL 不能使用绑定参数）；
 * - 发布迁移首版只做单事务安全的加表、加可空字段、加索引 / 唯一 / 关联约束；
 *   删除字段、修改既有字段定义、删除模型、为已有数据的模型新增必填字段等破坏性变更明确拒绝。
 */
import { createHash } from 'node:crypto';
import {
  APP_BUILDER_KEY_PATTERN,
  compileAppBuilderDefinition,
  type AppBuilderAction,
  type AppBuilderDefinition,
  type AppBuilderField,
  type AppBuilderFieldType,
  type AppBuilderPolicy,
  type AppBuilderView,
} from '@zenith/shared/app-builder';
import type {
  AppBuilderCompiledField,
  AppBuilderCompiledManifest,
  AppBuilderCompiledModel,
} from '../../db/schema/app-builder';

export const APP_BUILDER_RUNTIME_SCHEMA = 'app_builder';
export const APP_BUILDER_COMPILER_VERSION = 1 as const;

const MAX_IDENTIFIER_LENGTH = 63;
const SAFE_TABLE_NAME_RE = /^ab_[1-9]\d*_[a-z][a-z0-9_]{0,31}$/;
const SAFE_COLUMN_NAME_RE = /^f_[a-z][a-z0-9_]{0,31}$/;
const SAFE_OBJECT_NAME_RE = /^[a-z][a-z0-9_]*$/;

/** 定义字段类型到强类型 PG 列类型的唯一映射。 */
export const APP_BUILDER_FIELD_SQL_TYPE: Record<AppBuilderFieldType, string> = {
  text: 'text',
  integer: 'integer',
  decimal: 'numeric(24, 6)',
  boolean: 'boolean',
  date: 'date',
  enum: 'text',
  relation: 'integer',
};

function shortHash(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 8);
}

export function assertAppId(appId: number): number {
  if (!Number.isInteger(appId) || appId <= 0) throw new Error('应用 ID 无效');
  return appId;
}

/** 模型逻辑键 → 物理表名（每应用每模型一张）。 */
export function physicalModelTableName(appId: number, modelKey: string): string {
  assertAppId(appId);
  if (!APP_BUILDER_KEY_PATTERN.test(modelKey)) throw new Error(`模型键「${modelKey}」不是合法的物理标识`);
  return `ab_${appId}_${modelKey}`;
}

/** 字段逻辑键 → 物理列名。 */
export function physicalFieldColumnName(fieldKey: string): string {
  if (!APP_BUILDER_KEY_PATTERN.test(fieldKey)) throw new Error(`字段键「${fieldKey}」不是合法的物理标识`);
  return `f_${fieldKey}`;
}

export function assertSafePhysicalTableName(tableName: string): string {
  if (!SAFE_TABLE_NAME_RE.test(tableName) || tableName.length > MAX_IDENTIFIER_LENGTH) {
    throw new Error(`物理表名不在编译器白名单内：${tableName}`);
  }
  return tableName;
}

export function assertSafePhysicalColumnName(columnName: string): string {
  if (!SAFE_COLUMN_NAME_RE.test(columnName) || columnName.length > MAX_IDENTIFIER_LENGTH) {
    throw new Error(`物理列名不在编译器白名单内：${columnName}`);
  }
  return columnName;
}

/** 生成并校验对象名（约束 / 索引），超长时截断并追加稳定哈希保证同名不冲突。 */
export function appBuilderObjectName(tableName: string, purpose: string, key: string): string {
  assertSafePhysicalTableName(tableName);
  if (!SAFE_OBJECT_NAME_RE.test(purpose)) throw new Error(`对象用途不在白名单内：${purpose}`);
  const keyPart = key ? `_${key}` : '';
  const raw = `${tableName}_${purpose}${keyPart}`;
  if (raw.length <= MAX_IDENTIFIER_LENGTH) return raw;
  const digest = shortHash(raw);
  const suffix = `_${digest}`;
  return `${raw.slice(0, MAX_IDENTIFIER_LENGTH - suffix.length)}${suffix}`;
}

export function appBuilderFieldUniqueConstraintName(tableName: string, fieldKey: string): string {
  return appBuilderObjectName(tableName, 'u', fieldKey);
}

export function appBuilderFieldCheckConstraintName(tableName: string, fieldKey: string): string {
  return appBuilderObjectName(tableName, 'ck', fieldKey);
}

export function appBuilderFieldIndexName(tableName: string, fieldKey: string): string {
  return appBuilderObjectName(tableName, 'idx', fieldKey);
}

export function appBuilderFieldForeignKeyName(tableName: string, fieldKey: string): string {
  return appBuilderObjectName(tableName, 'fk', fieldKey);
}

export function appBuilderAppIdIdUniqueName(tableName: string): string {
  return appBuilderObjectName(tableName, 'app_id_uq', '');
}

function quoteIdentifier(name: string): string {
  if (!/^[a-z][a-z0-9_]*$/.test(name) || name.length > MAX_IDENTIFIER_LENGTH) {
    throw new Error(`非法 SQL 标识符：${name}`);
  }
  return `"${name}"`;
}

function quoteLiteral(value: string): string {
  if (value.includes('\0')) throw new Error('SQL 字面量包含非法字符');
  return `'${value.replaceAll("'", "''")}'`;
}

function tableRef(tableName: string): string {
  return `${quoteIdentifier(APP_BUILDER_RUNTIME_SCHEMA)}.${quoteIdentifier(assertSafePhysicalTableName(tableName))}`;
}

function fieldColumn(field: AppBuilderCompiledField): string {
  return quoteIdentifier(assertSafePhysicalColumnName(field.column));
}

function fieldTypeSql(field: AppBuilderCompiledField): string {
  return APP_BUILDER_FIELD_SQL_TYPE[field.type];
}

/** 编译已经过共享校验的定义，得到物理表 / 列清单。 */
export function compileAppBuilderManifest(appId: number, definition: AppBuilderDefinition): AppBuilderCompiledManifest {
  assertAppId(appId);
  const compiled = compileAppBuilderDefinition(definition);
  if (!compiled.ok) {
    const message = compiled.issues.map((issue) => `${issue.path}: ${issue.message}`).join('；');
    throw new Error(`应用定义不合法：${message}`);
  }
  return {
    compilerVersion: APP_BUILDER_COMPILER_VERSION,
    appId,
    models: compiled.definition.models.map((model) => compileModel(appId, model)),
  };
}

function compileModel(appId: number, model: AppBuilderDefinition['models'][number]): AppBuilderCompiledModel {
  return {
    key: model.key,
    label: model.label,
    tableName: physicalModelTableName(appId, model.key),
    fields: model.fields.map((field) => ({
      ...field,
      column: physicalFieldColumnName(field.key),
    })),
    views: model.views,
    policies: model.policies,
    actions: model.actions,
  };
}

/** 校验定义（结构 + 跨引用），返回共享层的稳定问题列表。 */
export function validateAppBuilderDefinition(input: unknown) {
  return compileAppBuilderDefinition(input);
}

export interface AppBuilderCompatibilityInput {
  readonly definition: AppBuilderDefinition;
  /** 当前物理注册表中已落地的模型（按模型键索引）。 */
  readonly existingModels: ReadonlyMap<string, AppBuilderCompiledModel>;
  /** 既有物理表当前行数（用于判断新增必填字段能否安全添加）。 */
  readonly rowCounts: ReadonlyMap<string, number>;
}

export interface AppBuilderCompatibilityIssue {
  readonly path: string;
  readonly code: string;
  readonly message: string;
}

function fieldSignature(
  field: Pick<AppBuilderField, 'type' | 'required' | 'unique' | 'indexed' | 'options' | 'targetModel'>,
) {
  return JSON.stringify({
    type: field.type,
    required: Boolean(field.required),
    unique: Boolean(field.unique),
    indexed: Boolean(field.indexed),
    options: field.type === 'enum' ? (field.options ?? []) : [],
    targetModel: field.type === 'relation' ? (field.targetModel ?? null) : null,
  });
}

/** 检查候选定义相对当前已落地物理结构是否只包含首版安全的兼容变更。 */
export function collectAppBuilderCompatibilityIssues(
  input: AppBuilderCompatibilityInput,
): AppBuilderCompatibilityIssue[] {
  const issues: AppBuilderCompatibilityIssue[] = [];
  const newKeys = new Set(input.definition.models.map((model) => model.key));
  for (const oldKey of input.existingModels.keys()) {
    if (!newKeys.has(oldKey)) {
      issues.push({
        path: 'models',
        code: 'destructive_model_removed',
        message: `首版暂不支持删除模型「${oldKey}」，破坏性变更需要审批或回填能力`,
      });
    }
  }
  for (const [modelIndex, model] of input.definition.models.entries()) {
    const existing = input.existingModels.get(model.key);
    if (!existing) continue;
    const oldFields = new Map(existing.fields.map((field) => [field.key, field]));
    const newFieldKeys = new Set(model.fields.map((field) => field.key));
    for (const oldKey of oldFields.keys()) {
      if (!newFieldKeys.has(oldKey)) {
        issues.push({
          path: `models[${modelIndex}].fields`,
          code: 'destructive_field_removed',
          message: `首版暂不支持删除字段「${oldKey}」，破坏性变更需要审批或回填能力`,
        });
      }
    }
    const rowCount = input.rowCounts.get(model.key) ?? 0;
    for (const [fieldIndex, field] of model.fields.entries()) {
      const oldField = oldFields.get(field.key);
      const fieldPath = `models[${modelIndex}].fields[${fieldIndex}]`;
      if (!oldField) {
        if (field.required && rowCount > 0) {
          issues.push({
            path: fieldPath,
            code: 'new_required_field_requires_backfill',
            message: `模型「${model.label}」已有 ${rowCount} 条记录，新增必填字段「${field.label}」需要回填或审批能力，首版暂不支持`,
          });
        }
        continue;
      }
      if (fieldSignature(oldField) !== fieldSignature(field)) {
        issues.push({
          path: fieldPath,
          code: 'destructive_field_change',
          message: `首版仅支持为既有模型新增兼容字段，不支持修改字段「${field.label}」的类型、必填、唯一、索引、枚举或关联定义`,
        });
      }
    }
  }
  return issues;
}

function fieldColumnDefinition(field: AppBuilderCompiledField): string {
  const nullable = field.required ? ' NOT NULL' : '';
  return `${fieldColumn(field)} ${fieldTypeSql(field)}${nullable}`;
}

function enumCheckClause(tableName: string, field: AppBuilderCompiledField): string | null {
  if (field.type !== 'enum') return null;
  const options = (field.options ?? []).map(quoteLiteral).join(', ');
  return `CONSTRAINT ${quoteIdentifier(appBuilderFieldCheckConstraintName(tableName, field.key))} CHECK (${fieldColumn(field)} IN (${options}))`;
}

function fieldConstraints(tableName: string, field: AppBuilderCompiledField): string[] {
  const constraints: string[] = [];
  if (field.unique) {
    constraints.push(
      `CONSTRAINT ${quoteIdentifier(appBuilderFieldUniqueConstraintName(tableName, field.key))} UNIQUE (${fieldColumn(field)})`,
    );
  }
  const check = enumCheckClause(tableName, field);
  if (check) constraints.push(check);
  return constraints;
}

function metadataIndexStatements(tableName: string): string[] {
  const ref = tableRef(tableName);
  const statements: string[] = [];
  statements.push(
    `CREATE INDEX ${quoteIdentifier(appBuilderObjectName(tableName, 'idx', 'scope'))} ON ${ref} ("app_id", "tenant_id", "owner_id", "archived_at")`,
  );
  statements.push(
    `CREATE INDEX ${quoteIdentifier(appBuilderObjectName(tableName, 'idx', 'dept'))} ON ${ref} ("app_id", "tenant_id", "department_id", "archived_at")`,
  );
  statements.push(
    `CREATE INDEX ${quoteIdentifier(appBuilderObjectName(tableName, 'idx', 'created'))} ON ${ref} ("app_id", "tenant_id", "archived_at", "created_at")`,
  );
  return statements;
}

function fieldIndexStatement(tableName: string, field: AppBuilderCompiledField): string | null {
  if (!field.indexed && field.type !== 'relation') return null;
  if (field.unique) return null;
  return `CREATE INDEX ${quoteIdentifier(appBuilderFieldIndexName(tableName, field.key))} ON ${tableRef(tableName)} (${fieldColumn(field)})`;
}

function rlsStatements(tableName: string): string[] {
  const ref = tableRef(tableName);
  const condition = `"tenant_id" IS NOT DISTINCT FROM app_security.app_builder_tenant_id() AND "app_id" = app_security.app_builder_app_id()`;
  return [
    `ALTER TABLE ${ref} ENABLE ROW LEVEL SECURITY`,
    `ALTER TABLE ${ref} FORCE ROW LEVEL SECURITY`,
    `CREATE POLICY "tenant_isolation" ON ${ref} FOR ALL TO "zenith_app", "zenith_app_builder_publisher", "zenith_readonly" USING (${condition}) WITH CHECK (${condition})`,
    `GRANT SELECT, INSERT, UPDATE ON ${ref} TO "zenith_app"`,
    `GRANT SELECT ON ${ref} TO "zenith_readonly"`,
    `GRANT USAGE, SELECT ON SEQUENCE ${quoteIdentifier(APP_BUILDER_RUNTIME_SCHEMA)}.${quoteIdentifier(`${assertSafePhysicalTableName(tableName)}_id_seq`)} TO "zenith_app"`,
  ];
}

/** 新模型物理表建表 SQL（不包含跨表外键，外键在所有新表建立后统一添加）。 */
export function buildCreateModelTableStatements(model: AppBuilderCompiledModel): string[] {
  const tableName = assertSafePhysicalTableName(model.tableName);
  const ref = tableRef(tableName);
  const columns = [
    `"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY`,
    `"tenant_id" integer`,
    `"app_id" integer NOT NULL`,
    `"revision" integer NOT NULL DEFAULT 1`,
    `"owner_id" integer NOT NULL`,
    `"department_id" integer`,
    `"created_by" integer`,
    `"updated_by" integer`,
    `"archived_at" timestamptz`,
    `"archived_by" integer`,
    `"created_at" timestamptz NOT NULL DEFAULT now()`,
    `"updated_at" timestamptz NOT NULL DEFAULT now()`,
    ...model.fields.map(fieldColumnDefinition),
  ];
  const constraints = [
    `CONSTRAINT ${quoteIdentifier(appBuilderAppIdIdUniqueName(tableName))} UNIQUE ("app_id", "id")`,
    ...model.fields.flatMap((field) => fieldConstraints(tableName, field)),
  ];
  const statements = [`CREATE TABLE ${ref} (\n  ${[...columns, ...constraints].join(',\n  ')}\n)`];
  statements.push(...metadataIndexStatements(tableName));
  for (const field of model.fields) {
    const index = fieldIndexStatement(tableName, field);
    if (index) statements.push(index);
  }
  statements.push(...rlsStatements(tableName));
  return statements;
}

/** 给既有模型新增兼容字段（只允许可空字段；空表上允许必填字段）。 */
export function buildAddModelFieldStatements(
  model: AppBuilderCompiledModel,
  field: AppBuilderCompiledField,
  options: { readonly allowNotNull: boolean },
): string[] {
  const tableName = assertSafePhysicalTableName(model.tableName);
  const ref = tableRef(tableName);
  const statements: string[] = [];
  const nullability = field.required && options.allowNotNull ? ' NOT NULL' : '';
  statements.push(`ALTER TABLE ${ref} ADD COLUMN ${fieldColumn(field)} ${fieldTypeSql(field)}${nullability}`);
  const constraints = fieldConstraints(tableName, field);
  if (constraints.length > 0) {
    statements.push(`ALTER TABLE ${ref} ADD ${constraints.join(', ')}`);
  }
  const index = fieldIndexStatement(tableName, field);
  if (index) statements.push(index);
  return statements;
}

/** 关联字段外键：同一 app 内引用目标模型记录。 */
export function buildRelationForeignKeyStatement(
  sourceModel: AppBuilderCompiledModel,
  field: AppBuilderCompiledField,
  targetModel: AppBuilderCompiledModel,
): string {
  const sourceRef = tableRef(sourceModel.tableName);
  const targetRef = tableRef(targetModel.tableName);
  const constraint = quoteIdentifier(appBuilderFieldForeignKeyName(sourceModel.tableName, field.key));
  return `ALTER TABLE ${sourceRef} ADD CONSTRAINT ${constraint} FOREIGN KEY ("app_id", ${fieldColumn(field)}) REFERENCES ${targetRef} ("app_id", "id") ON DELETE RESTRICT`;
}

export interface AppBuilderPublishPlan {
  readonly newModels: readonly AppBuilderCompiledModel[];
  readonly addedFields: readonly {
    readonly model: AppBuilderCompiledModel;
    readonly field: AppBuilderCompiledField;
    readonly allowNotNull: boolean;
  }[];
  readonly foreignKeys: readonly {
    readonly sourceModel: AppBuilderCompiledModel;
    readonly field: AppBuilderCompiledField;
    readonly targetModel: AppBuilderCompiledModel;
  }[];
}

/**
 * 根据旧注册表与候选清单生成首版物理迁移计划。
 * 调用前必须已通过共享校验与 `collectAppBuilderCompatibilityIssues`。
 */
export function buildAppBuilderPublishPlan(input: {
  readonly manifest: AppBuilderCompiledManifest;
  readonly existingModels: ReadonlyMap<string, AppBuilderCompiledModel>;
  readonly rowCounts: ReadonlyMap<string, number>;
}): AppBuilderPublishPlan {
  const modelByKey = new Map(input.manifest.models.map((model) => [model.key, model]));
  const newModels: AppBuilderCompiledModel[] = [];
  const addedFields: { model: AppBuilderCompiledModel; field: AppBuilderCompiledField; allowNotNull: boolean }[] = [];
  const foreignKeys: {
    sourceModel: AppBuilderCompiledModel;
    field: AppBuilderCompiledField;
    targetModel: AppBuilderCompiledModel;
  }[] = [];

  for (const model of input.manifest.models) {
    const oldModel = input.existingModels.get(model.key);
    if (!oldModel) {
      newModels.push(model);
      for (const field of model.fields) {
        if (field.type !== 'relation' || !field.targetModel) continue;
        const target = modelByKey.get(field.targetModel);
        if (!target) throw new Error(`关联目标模型「${field.targetModel}」不存在`);
        foreignKeys.push({ sourceModel: model, field, targetModel: target });
      }
      continue;
    }
    const oldFieldKeys = new Set(oldModel.fields.map((field) => field.key));
    const rowCount = input.rowCounts.get(model.key) ?? 0;
    for (const field of model.fields) {
      if (oldFieldKeys.has(field.key)) continue;
      const allowNotNull = rowCount === 0;
      if (field.required && !allowNotNull) {
        throw new Error(`模型「${model.label}」新增必填字段「${field.label}」需要回填或审批能力`);
      }
      addedFields.push({ model, field, allowNotNull });
      if (field.type !== 'relation' || !field.targetModel) continue;
      const target = modelByKey.get(field.targetModel);
      if (!target) throw new Error(`关联目标模型「${field.targetModel}」不存在`);
      foreignKeys.push({ sourceModel: model, field, targetModel: target });
    }
  }
  return { newModels, addedFields, foreignKeys };
}

/** 生成完整发布 DDL（按执行顺序：建表 / 加列 → 外键）。 */
export function buildAppBuilderPublishDdl(plan: AppBuilderPublishPlan): string[] {
  const statements: string[] = [];
  for (const model of plan.newModels) statements.push(...buildCreateModelTableStatements(model));
  for (const { model, field, allowNotNull } of plan.addedFields) {
    statements.push(...buildAddModelFieldStatements(model, field, { allowNotNull }));
  }
  for (const { sourceModel, field, targetModel } of plan.foreignKeys) {
    statements.push(buildRelationForeignKeyStatement(sourceModel, field, targetModel));
  }
  return statements;
}

/** 安全标签/枚举等仅用于元数据的辅助，不在 SQL 中使用。 */
export function modelSearchFields(model: AppBuilderCompiledModel): AppBuilderCompiledField[] {
  return model.fields.filter((field) => field.type === 'text' || field.type === 'enum' || field.type === 'date');
}

export type { AppBuilderAction, AppBuilderField, AppBuilderPolicy, AppBuilderView };
