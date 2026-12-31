import { createHash } from 'node:crypto';
import { stableStringify } from '@zenith/shared/core';
import { compileAppBuilderDefinition } from '@zenith/shared/app-builder';
import type { AppBuilderDefinition, AppBuilderModel, AppBuilderRecoveryPlan } from '@zenith/shared/app-builder';
import { HTTPException } from 'hono/http-exception';
import { sql } from 'drizzle-orm';
import type {
  AppBuilderAppRow,
  AppBuilderCompiledField,
  AppBuilderRecoverySource,
  AppBuilderReleaseRow,
} from '../../db/schema';
import type { DbTransaction } from '../../db/types';
import { APP_BUILDER_FIELD_SQL_TYPE, compilerTableRef } from './app-builder-compiler';
import type { PreparedAppBuilderMigration } from './app-builder-migration';
import { columnRef, executeRows, tableRef } from './app-builder-runtime-sql';

const recordColumns = [
  'id',
  'tenant_id',
  'app_id',
  'revision',
  'owner_id',
  'department_id',
  'created_by',
  'updated_by',
  'archived_at',
  'archived_by',
  'created_at',
  'updated_at',
] as const;

const recoveryRows = (app: AppBuilderAppRow, version: number, modelKey: string) => sql`
  SELECT record_id, snapshot FROM public.app_builder_recovery_rows
  WHERE app_id = ${app.id} AND tenant_id IS NOT DISTINCT FROM ${app.tenantId}::integer
    AND version = ${version} AND model_key = ${modelKey}`;

export async function captureAppBuilderRecovery(
  tx: DbTransaction,
  app: AppBuilderAppRow,
  version: number,
  plan: PreparedAppBuilderMigration,
  previous: AppBuilderCompiledModels,
): Promise<AppBuilderRecoverySource[] | undefined> {
  const sources = new Map<string, AppBuilderRecoverySource>();
  for (const model of plan.removedModels)
    sources.set(model.key, { model, fields: model.fields.map(({ key }) => key), removedModel: true });
  for (const change of [
    ...plan.removedFields,
    ...plan.fields.filter(({ previous: old, field, fill }) => old && (old.type !== field.type || fill)),
  ]) {
    const model = previous.get(change.model.key);
    if (!model) continue;
    const entry = sources.get(model.key) ?? { model, fields: [], removedModel: false };
    entry.fields.push(change.field.key);
    sources.set(model.key, entry);
  }
  for (const { model, fields, removedModel } of sources.values()) {
    const columns = model.fields.filter(({ key }) => fields.includes(key)).map(({ column }) => column);
    const keys = [...(removedModel ? recordColumns : []), ...columns];
    const snapshot = sql`(SELECT jsonb_object_agg(pair.key, pair.value) FROM jsonb_each(to_jsonb(record)) pair
      WHERE pair.key IN (${sql.join(
        keys.map((key) => sql`${key}`),
        sql`, `,
      )}))`;
    await tx.execute(sql`INSERT INTO public.app_builder_recovery_rows (tenant_id, app_id, version, model_key, record_id, snapshot)
      SELECT ${app.tenantId}::integer, ${app.id}, ${version}, ${model.key}, record.id, ${snapshot}
      FROM ${tableRef(model.tableName)} AS record`);
  }
  return sources.size ? [...sources.values()] : undefined;
}

type AppBuilderCompiledModels = ReadonlyMap<string, AppBuilderRecoverySource['model']>;
type FieldRestore = { modelKey: string; old: AppBuilderCompiledField; destination: string };
type Recovery = {
  definition: AppBuilderDefinition;
  summary: AppBuilderRecoveryPlan;
  restoredModels: AppBuilderRecoverySource['model'][];
  restoredFields: FieldRestore[];
};

function uncompiledModel({
  tableName: _tableName,
  fields,
  ...model
}: AppBuilderRecoverySource['model']): AppBuilderModel {
  return { ...structuredClone(model), fields: fields.map(({ column: _column, ...field }) => structuredClone(field)) };
}

function availableFieldKey(model: AppBuilderModel, key: string) {
  if (!model.fields.some((field) => field.key === key)) return key;
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? '_recovered' : `_recovered_${n}`;
    const candidate = `${key.slice(0, 32 - suffix.length)}${suffix}`;
    if (!model.fields.some((field) => field.key === candidate)) return candidate;
  }
}

function addRecoveredField(
  model: AppBuilderModel,
  source: AppBuilderRecoverySource['model'],
  old: AppBuilderCompiledField,
) {
  const key = availableFieldKey(model, old.key);
  const { column: _column, ...field } = old;
  model.fields.push({
    ...field,
    key,
    label: key === old.key ? old.label : `${old.label.slice(0, 92)}（已恢复）`,
    required: false,
  });
  for (const policy of model.policies) {
    const original = source.policies.find((rule) => rule.role === policy.role && rule.scope === policy.scope);
    if (original?.readFields.includes(old.key)) policy.readFields.push(key);
    if (original?.writeFields.includes(old.key)) policy.writeFields.push(key);
  }
  for (const view of model.views) {
    if (source.views.find((candidate) => candidate.key === view.key)?.columns.includes(old.key)) view.columns.push(key);
  }
  return key;
}

export async function prepareAppBuilderRecovery(
  tx: DbTransaction,
  app: AppBuilderAppRow,
  release: AppBuilderReleaseRow,
): Promise<Recovery> {
  const definition = structuredClone(release.definition);
  const steps: AppBuilderRecoveryPlan['steps'] = [];
  const restoredModels: Recovery['restoredModels'] = [];
  const restoredFields: FieldRestore[] = [];
  for (const source of release.recovery ?? []) {
    const { model } = source;
    const rows = recoveryRows(app, release.version, model.key);
    const existingTarget = definition.models.find(({ key }) => key === model.key);
    if (source.removedModel && !existingTarget) {
      const [count] = await executeRows<{ total: number }>(
        tx,
        sql`SELECT count(*)::integer AS total FROM (${rows}) backup`,
      );
      definition.models.push(uncompiledModel(model));
      restoredModels.push(model);
      steps.push({ model: model.label, field: null, destination: null, restoredRows: count.total, preservedRows: 0 });
      continue;
    }
    const target = existingTarget;
    if (!target) throw new Error('Recovery model is missing from the active definition');
    if (source.removedModel) {
      // 优先现行定义与后续数据：模型键被现行定义重新使用时，只把缺失的历史字段恢复为独立可空列，
      // 不覆盖现行模型、策略与记录；已有同 id 记录只回填新增恢复列。
      const [totals] = await executeRows<{ restored: number; preserved: number }>(
        tx,
        sql`
        SELECT count(backup.record_id)::integer AS restored, count(*) FILTER (WHERE backup.record_id IS NULL)::integer AS preserved
        FROM ${tableRef(model.tableName)} AS current LEFT JOIN (${rows}) backup ON current.id = backup.record_id`,
      );
      for (const field of model.fields.filter(({ key }) => !target.fields.some((item) => item.key === key))) {
        const destination = addRecoveredField(target, model, field);
        restoredFields.push({ modelKey: model.key, old: field, destination });
        steps.push({
          model: model.label,
          field: field.label,
          destination,
          restoredRows: totals.restored,
          preservedRows: totals.preserved,
        });
      }
      continue;
    }
    const [totals] = await executeRows<{ restored: number; preserved: number }>(
      tx,
      sql`
      SELECT count(backup.record_id)::integer AS restored, count(*) FILTER (WHERE backup.record_id IS NULL)::integer AS preserved
      FROM ${tableRef(model.tableName)} AS current LEFT JOIN (${rows}) backup ON current.id = backup.record_id`,
    );
    for (const field of model.fields.filter(({ key }) => source.fields.includes(key))) {
      const destination = addRecoveredField(target, model, field);
      restoredFields.push({ modelKey: model.key, old: field, destination });
      steps.push({
        model: model.label,
        field: field.label,
        destination,
        restoredRows: totals.restored,
        preservedRows: totals.preserved,
      });
    }
  }
  const compiled = compileAppBuilderDefinition(definition);
  if (!compiled.ok) {
    const issue = compiled.issues[0];
    throw new HTTPException(409, {
      message: issue
        ? `恢复后的定义引用完整性校验失败：${issue.path} ${issue.message}`
        : '恢复后的定义引用完整性校验失败',
    });
  }
  const fingerprint = createHash('sha256')
    .update(stableStringify({ appId: app.id, revision: app.revision, version: release.version, definition, steps }))
    .digest('hex');
  return { definition, summary: { fingerprint, steps }, restoredModels, restoredFields };
}

export async function restoreAppBuilderRows(
  tx: DbTransaction,
  app: AppBuilderAppRow,
  version: number,
  recovery: Recovery,
  target: AppBuilderCompiledModels,
) {
  for (const model of recovery.restoredModels) {
    const rows = recoveryRows(app, version, model.key);
    const table = tableRef(model.tableName);
    await tx.execute(sql`INSERT INTO ${table} OVERRIDING SYSTEM VALUE
      SELECT (jsonb_populate_record(NULL::${table}, backup.snapshot)).* FROM (${rows}) backup`);
    // The restored table's identity must continue past every restored business record, including archived rows.
    await tx.execute(sql`SELECT setval(pg_get_serial_sequence(${compilerTableRef(model.tableName)}, 'id'), max(id))
      FROM ${table} HAVING count(*) > 0`);
  }
  for (const step of recovery.restoredFields) {
    const model = target.get(step.modelKey);
    const field = model?.fields.find(({ key }) => key === step.destination);
    if (!model || !field) throw new Error('Recovery field is missing from the target definition');
    const table = tableRef(model.tableName);
    const rows = recoveryRows(app, version, model.key);
    await tx.execute(sql`UPDATE ${table} AS current
      SET ${columnRef(field.column)} = CAST(backup.snapshot->>${step.old.column} AS ${sql.raw(APP_BUILDER_FIELD_SQL_TYPE[field.type])}),
        revision = current.revision + 1, updated_at = now()
      FROM (${rows}) backup WHERE current.id = backup.record_id`);
  }
}
