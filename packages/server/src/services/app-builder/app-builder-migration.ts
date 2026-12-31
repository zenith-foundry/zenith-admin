import { createHash } from 'node:crypto';
import { stableStringify } from '@zenith/shared/core';
import type {
  AppBuilderBackfill,
  AppBuilderDefinitionIssue,
  AppBuilderDynamicValue,
  AppBuilderMigrationPlan,
} from '@zenith/shared/app-builder';
import { sql, type SQL } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import type {
  AppBuilderCompiledField,
  AppBuilderCompiledManifest,
  AppBuilderCompiledModel,
} from '../../db/schema/app-builder';
import type { DbExecutor, DbTransaction } from '../../db/types';
import { getPgErrorCode } from '../../lib/db-errors';
import { coerceFieldWriteValue } from './app-builder-authorization';
import {
  APP_BUILDER_FIELD_SQL_TYPE,
  APP_BUILDER_RUNTIME_SCHEMA,
  appBuilderFieldCheckConstraintName,
  appBuilderFieldForeignKeyName,
  appBuilderFieldIndexName,
  appBuilderFieldUniqueConstraintName,
  buildCreateModelTableStatements,
  buildFieldConstraintsAndIndex,
  buildRelationForeignKeyStatement,
  compilerTableRef,
  fieldSignature,
  quoteIdentifier,
} from './app-builder-compiler';
import { columnRef, countDynamicModelRows, executeRows, tableRef, writeValueSql } from './app-builder-runtime-sql';

type FieldMigration = {
  model: AppBuilderCompiledModel;
  field: AppBuilderCompiledField;
  previous?: AppBuilderCompiledField;
  fill?: { value: AppBuilderDynamicValue; replace: boolean };
};

type RemovedField = { model: AppBuilderCompiledModel; field: AppBuilderCompiledField };

export type PreparedAppBuilderMigration = {
  newModels: AppBuilderCompiledModel[];
  removedModels: AppBuilderCompiledModel[];
  removedFields: RemovedField[];
  fields: FieldMigration[];
  target: ReadonlyMap<string, AppBuilderCompiledModel>;
  issues: AppBuilderDefinitionIssue[];
  summary?: AppBuilderMigrationPlan;
};

const fieldPath = (model: string, field?: string) => (field ? `models.${model}.fields.${field}` : `models.${model}`);
const entryKey = (model: string, field: string) => `${model}.${field}`;

function validateBackfills(backfills: readonly AppBuilderBackfill[], plan: PreparedAppBuilderMigration) {
  const changes = new Map(plan.fields.map((change) => [entryKey(change.model.key, change.field.key), change]));
  const seen = new Set<string>();
  for (const { model, field, value, replace } of backfills) {
    const key = entryKey(model, field);
    const path = fieldPath(model, field);
    const change = changes.get(key);
    if (!change || seen.has(key)) {
      plan.issues.push({
        path,
        code: 'invalid_backfill_target',
        message: '回填字段必须属于本次结构迁移，且只可配置一次',
      });
      continue;
    }
    seen.add(key);
    try {
      if (value === null && (change.field.required || !replace))
        throw new HTTPException(400, { message: '此回填需要非空值' });
      if (typeof value === 'string' && !value.trim()) {
        throw new HTTPException(400, { message: '请填写非空回填值。需要清空时请选择清空方式' });
      }
      change.fill = { value: coerceFieldWriteValue(change.field, value), replace: !!replace };
    } catch (error) {
      if (!(error instanceof HTTPException)) throw error;
      plan.issues.push({ path, code: 'invalid_backfill_value', message: error.message });
    }
  }
}

function convertedExpression(change: FieldMigration): SQL {
  const { field, previous, fill } = change;
  const type = sql.raw(APP_BUILDER_FIELD_SQL_TYPE[field.type]);
  if (fill?.replace || !previous)
    return fill && fill.value !== null ? writeValueSql(field, fill.value) : sql`NULL::${type}`;
  const source = columnRef(previous.column);
  const converted =
    previous.type === field.type
      ? source
      : previous.type === 'decimal' && field.type === 'integer'
        ? sql`CAST(${source} AS integer)`
        : sql`CAST(${source}::text AS ${type})`;
  return fill ? sql`coalesce(${converted}, ${writeValueSql(field, fill.value)})` : converted;
}

function addIssue(plan: PreparedAppBuilderMigration, change: FieldMigration, code: string, message: string) {
  plan.issues.push({ path: fieldPath(change.model.key, change.field.key), code, message });
}

async function validateFieldData(tx: DbTransaction, plan: PreparedAppBuilderMigration, change: FieldMigration) {
  const { model, field, fill, previous } = change;
  const table = tableRef(model.tableName);
  try {
    await tx.transaction(async (check) => {
      if (previous && !fill?.replace) {
        const relationChanged =
          previous.type === 'relation' && field.type === 'relation' && previous.targetModel !== field.targetModel;
        const fractional = previous.type === 'decimal' && field.type === 'integer';
        const source = columnRef(previous.column);
        if (relationChanged || fractional) {
          const blocked = relationChanged ? sql`${source} IS NOT NULL` : sql`${source} <> trunc(${source})`;
          const [result] = await executeRows<{ invalid: boolean }>(
            check,
            sql`SELECT EXISTS (SELECT 1 FROM ${table} WHERE ${blocked}) AS invalid`,
          );
          if (result?.invalid) {
            addIssue(
              plan,
              change,
              'lossy_conversion',
              relationChanged ? '关联目标变更需要显式替换旧关联' : '存在非整数小数，请清理数据或明确替换旧值',
            );
            return;
          }
        }
      }
      const expression = convertedExpression(change);
      const validity = [field.required ? sql`value IS NULL` : sql`FALSE`];
      if (field.required && field.type === 'text') validity.push(sql`value ~ '^[[:space:]]*$'`);
      if (field.type === 'enum') {
        const options = sql.join(
          (field.options ?? []).map((value) => sql`${value}`),
          sql`, `,
        );
        validity.push(sql`value IS NOT NULL AND value NOT IN (${options})`);
      }
      if (field.type === 'relation' && field.targetModel) {
        const target = plan.target.get(field.targetModel);
        if (!target) throw new Error('Migration relation target is missing');
        validity.push(
          plan.newModels.includes(target)
            ? sql`value IS NOT NULL`
            : sql`value IS NOT NULL AND NOT EXISTS
          (SELECT 1 FROM ${tableRef(target.tableName)} AS target WHERE target.id = converted.value AND target.archived_at IS NULL)`,
        );
      }
      const duplicates = field.unique
        ? sql` OR EXISTS (SELECT 1 FROM converted WHERE value IS NOT NULL GROUP BY value HAVING count(*) > 1)`
        : sql``;
      const [result] = await executeRows<{ invalid: boolean }>(
        check,
        sql`
        WITH converted AS MATERIALIZED (SELECT ${expression} AS value FROM ${table})
        SELECT (SELECT count(value) FROM converted) AS converted_count,
          EXISTS (SELECT 1 FROM converted WHERE ${sql.join(
            validity.map((item) => sql`(${item})`),
            sql` OR `,
          )})
          ${duplicates} AS invalid`,
      );
      if (result?.invalid)
        addIssue(plan, change, 'migration_constraint_violation', '现有记录无法满足新字段的必填、唯一、枚举或关联约束');
    });
  } catch (error) {
    if (!getPgErrorCode(error)?.startsWith('22')) throw error;
    addIssue(plan, change, 'migration_cast_failed', '现有字段值无法转换为目标类型，请修正数据或配置明确的替换值');
  }
}

export async function prepareAppBuilderMigration(
  tx: DbTransaction,
  manifest: AppBuilderCompiledManifest,
  existing: ReadonlyMap<string, AppBuilderCompiledModel>,
  backfills: readonly AppBuilderBackfill[] = [],
): Promise<PreparedAppBuilderMigration> {
  const target = new Map(manifest.models.map((model) => [model.key, model]));
  const plan: PreparedAppBuilderMigration = {
    target,
    newModels: [],
    removedModels: [],
    removedFields: [],
    fields: [],
    issues: [],
  };
  for (const model of manifest.models) {
    const previousModel = existing.get(model.key);
    if (!previousModel) {
      plan.newModels.push(model);
      continue;
    }
    const previousFields = new Map(previousModel.fields.map((field) => [field.key, field]));
    for (const field of model.fields) {
      const previous = previousFields.get(field.key);
      if (!previous || fieldSignature(previous) !== fieldSignature(field)) plan.fields.push({ model, field, previous });
    }
    const nextFields = new Set(model.fields.map((field) => field.key));
    for (const field of previousModel.fields) if (!nextFields.has(field.key)) plan.removedFields.push({ model, field });
  }
  plan.removedModels = [...existing.values()].filter((model) => !target.has(model.key));
  validateBackfills(backfills, plan);

  const steps: AppBuilderMigrationPlan['steps'] = [];
  const counts = new Map<string, number>();
  async function rows(model: AppBuilderCompiledModel) {
    const count = counts.get(model.key) ?? (await countDynamicModelRows(tx, model));
    counts.set(model.key, count);
    return count;
  }
  for (const model of plan.removedModels) {
    steps.push({
      kind: 'remove-model',
      model: model.key,
      field: null,
      affectedRows: await rows(model),
      description: `删除模型「${model.label}」及全部记录`,
    });
  }
  for (const { model, field } of plan.removedFields) {
    steps.push({
      kind: 'remove-field',
      model: model.key,
      field: field.key,
      affectedRows: await rows(model),
      description: `删除「${model.label}」的字段「${field.label}」和该列数据`,
    });
  }
  for (const change of plan.fields) {
    const { model, field, previous, fill } = change;
    if (!previous && !field.required && !fill) continue;
    const affectedRows = await rows(model);
    if (!previous && !affectedRows && !fill) continue;
    steps.push({
      kind: previous ? 'change-field' : 'backfill-field',
      model: model.key,
      field: field.key,
      affectedRows,
      description: `迁移「${model.label}」的字段「${field.label}」${fill ? (fill.replace ? '（替换全部旧值）' : '（仅回填空值）') : ''}`,
    });
    if (affectedRows) await validateFieldData(tx, plan, change);
  }
  if (steps.length) {
    // Every confirmation is bound to this installation, the physical baseline, target definition, fill values and row counts.
    const source = [...existing.values()].sort((left, right) => left.key.localeCompare(right.key));
    const fingerprint = createHash('sha256')
      .update(stableStringify({ source, manifest, backfills, steps }))
      .digest('hex');
    plan.summary = { fingerprint, steps };
  }
  return plan;
}

async function runDdl(tx: DbExecutor, statements: readonly string[]) {
  for (const statement of statements) await tx.execute(sql.raw(statement));
}

function removeFieldDependencies({ model, field }: RemovedField) {
  const name = model.tableName;
  const ref = compilerTableRef(name);
  return [
    appBuilderFieldCheckConstraintName(name, field.key),
    appBuilderFieldUniqueConstraintName(name, field.key),
    appBuilderFieldForeignKeyName(name, field.key),
  ]
    .map((constraint) => `ALTER TABLE ${ref} DROP CONSTRAINT IF EXISTS ${quoteIdentifier(constraint)}`)
    .concat(
      `DROP INDEX IF EXISTS ${quoteIdentifier(APP_BUILDER_RUNTIME_SCHEMA)}.${quoteIdentifier(appBuilderFieldIndexName(name, field.key))}`,
    );
}

async function migrateField(tx: DbExecutor, change: FieldMigration) {
  const { model, field, previous, fill } = change;
  const ref = tableRef(model.tableName);
  const column = columnRef(field.column);
  const type = sql.raw(APP_BUILDER_FIELD_SQL_TYPE[field.type]);
  if (!previous) {
    await tx.execute(sql`ALTER TABLE ${ref} ADD COLUMN ${column} ${type}`);
  } else {
    if (previous.required && (!field.required || fill?.replace))
      await tx.execute(sql`ALTER TABLE ${ref} ALTER COLUMN ${column} DROP NOT NULL`);
    if (previous.type !== field.type) {
      const conversion = fill?.replace ? sql`NULL::${type}` : convertedExpression({ ...change, fill: undefined });
      await tx.execute(sql`ALTER TABLE ${ref} ALTER COLUMN ${column} TYPE ${type} USING ${conversion}`);
    }
  }
  if (fill) {
    const where = fill.replace ? sql`` : sql`WHERE ${column} IS NULL`;
    await tx.execute(
      sql`UPDATE ${ref} SET ${column} = ${writeValueSql(field, fill.value)}, revision = revision + 1, updated_at = now() ${where}`,
    );
  }
  if (field.required) await tx.execute(sql`ALTER TABLE ${ref} ALTER COLUMN ${column} SET NOT NULL`);
  await runDdl(tx, buildFieldConstraintsAndIndex(model, field));
}

export async function applyAppBuilderMigration(
  tx: DbTransaction,
  plan: PreparedAppBuilderMigration,
  restoreRows?: () => Promise<void>,
) {
  for (const model of plan.removedModels)
    for (const field of model.fields) {
      if (field.type === 'relation') await runDdl(tx, removeFieldDependencies({ model, field }));
    }
  for (const entry of plan.removedFields) await runDdl(tx, removeFieldDependencies(entry));
  for (const change of plan.fields) {
    if (change.previous) await runDdl(tx, removeFieldDependencies({ model: change.model, field: change.previous }));
  }
  for (const model of plan.removedModels) await tx.execute(sql`DROP TABLE ${tableRef(model.tableName)}`);
  for (const { model, field } of plan.removedFields)
    await tx.execute(sql`ALTER TABLE ${tableRef(model.tableName)} DROP COLUMN ${columnRef(field.column)}`);
  for (const model of plan.newModels) await runDdl(tx, buildCreateModelTableStatements(model));
  for (const change of plan.fields) await migrateField(tx, change);
  await restoreRows?.();
  const relations = [
    ...plan.fields,
    ...plan.newModels.flatMap((model) => model.fields.map((field) => ({ model, field }))),
  ];
  for (const { model, field } of relations) {
    if (field.type !== 'relation' || !field.targetModel) continue;
    const target = plan.target.get(field.targetModel);
    if (!target) throw new Error('Migration relation target is missing');
    await runDdl(tx, [buildRelationForeignKeyStatement(model, field, target)]);
  }
}
