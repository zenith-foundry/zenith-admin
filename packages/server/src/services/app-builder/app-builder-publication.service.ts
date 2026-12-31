import { createHash } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNotNull, lt, max, sql } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { stableStringify } from '@zenith/shared/core';
import {
  compileAppBuilderDefinition,
  type AppBuilderApp,
  type AppBuilderDefinition,
  type AppBuilderDelivery,
  type AppBuilderRelease,
  type AppBuilderReleaseSummary,
  type AppBuilderValidationResult,
  type PublishAppBuilderInput,
  type ValidateAppBuilderDraftInput,
} from '@zenith/shared/app-builder';
import { appBuilderPublishExecutor, db } from '../../db';
import type { DbExecutor, DbTransaction } from '../../db/types';
import {
  appBuilderApps,
  appBuilderChanges,
  appBuilderModelTables,
  appBuilderReleases,
  type AppBuilderAppRow,
  type AppBuilderCompiledManifest,
  type AppBuilderModelTableRow,
  type AppBuilderRecoverySource,
} from '../../db/schema';
import { currentAuditUserId } from '../../lib/audit-context';
import { requireRow } from '../../lib/db-assert';
import { flushTransactionEffects } from '../../lib/transaction-effects';
import { exactTenantCondition } from '../../lib/tenant';
import { compileAppBuilderManifest, fieldSignature } from './app-builder-compiler';
import { dynamicTableExists, throwAppBuilderPgError } from './app-builder-runtime-sql';
import { writeAppBuilderAudit } from './app-builder-audit';
import {
  applyAppBuilderMigration,
  prepareAppBuilderMigration,
  type PreparedAppBuilderMigration,
} from './app-builder-migration';
import { captureAppBuilderRecovery, prepareAppBuilderRecovery, restoreAppBuilderRows } from './app-builder-recovery';
import { appBuilderWorkflowBindingIssues } from './app-builder-workflow-definitions';
import { assertCurrentTaskExecution } from '../../lib/task-center/execution';
import { appBuilderDraftReleaseKind, appBuilderStructureFingerprint } from './app-builder-release-kind';
import { appBuilderRoleBindingIssues } from './app-builder-role-bindings';
import {
  applyAppBuilderFence,
  loadActiveReleaseContext,
  loadVisibleAppRow,
  mapAppBuilderApp,
  mapAppBuilderRelease,
  mapAppBuilderReleaseSummary,
} from './app-builder.service';

type PublicationTask = { taskId: number; tenantId: number | null };

async function configurePublicationTransaction(tx: DbTransaction, task?: PublicationTask) {
  await tx.execute(sql`SET LOCAL lock_timeout = '5s'`);
  await tx.execute(task ? sql`SET LOCAL statement_timeout = '4min'` : sql`SET LOCAL statement_timeout = '20s'`);
  if (task) await tx.execute(sql`SET LOCAL transaction_timeout = '5min'`);
  await tx.execute(sql`SET LOCAL standard_conforming_strings = on`);
}

async function getPublishedTaskResult(tx: DbTransaction, app: AppBuilderAppRow, task?: PublicationTask) {
  if (!task) return undefined;
  if (app.tenantId !== task.tenantId) throw new HTTPException(404, { message: '应用不在任务租户中' });
  const [receipt] = await tx
    .select({ version: appBuilderReleases.version })
    .from(appBuilderReleases)
    .where(
      and(
        eq(appBuilderReleases.appId, app.id),
        eq(appBuilderReleases.publicationTaskId, task.taskId),
        exactTenantCondition(appBuilderReleases.tenantId, app.tenantId),
      ),
    );
  return receipt ? mapAppBuilderApp({ ...app, activeVersion: receipt.version }) : undefined;
}

async function loadExistingModelRows(
  executor: DbExecutor,
  app: Pick<AppBuilderAppRow, 'id' | 'tenantId'>,
): Promise<AppBuilderModelTableRow[]> {
  return executor
    .select()
    .from(appBuilderModelTables)
    .where(
      and(eq(appBuilderModelTables.appId, app.id), exactTenantCondition(appBuilderModelTables.tenantId, app.tenantId)),
    );
}

/** Static, dependency and read-only data checks use the same field plan as publication. */
export async function validateAppBuilderDraft(
  appId: number,
  input: ValidateAppBuilderDraftInput,
): Promise<AppBuilderValidationResult> {
  return db.transaction(async (tx) => {
    const app = await loadVisibleAppRow(tx, appId, { forShare: true });
    return validateAppBuilderDraftInTransaction(tx, app, input);
  });
}

export async function validateAppBuilderDraftInTransaction(
  tx: DbTransaction,
  app: AppBuilderAppRow,
  input: ValidateAppBuilderDraftInput,
): Promise<AppBuilderValidationResult> {
  await applyAppBuilderFence(tx, app);
  const compiled = compileAppBuilderDefinition(input.definition === undefined ? app.draft : input.definition);
  if (!compiled.ok) return { ok: false, issues: [...compiled.issues] };
  const existing = await loadExistingModelRows(tx, app);
  const issues = await appBuilderWorkflowBindingIssues(tx, compiled.definition, app.tenantId);
  if (app.draftDelivery) issues.push(...(await appBuilderRoleBindingIssues(tx, compiled.definition, app.tenantId)));
  for (const row of existing) {
    if (!(await dynamicTableExists(tx, row.tableName))) {
      issues.push({ path: `models.${row.modelKey}`, code: 'physical_table_missing', message: '模型数据表缺失' });
    }
  }
  if (issues.length) return { ok: false, issues };
  const releaseKind = appBuilderDraftReleaseKind(
    existing.map((row) => row.model),
    compiled.definition,
  );
  const migration = await prepareAppBuilderMigration(
    tx,
    compileAppBuilderManifest(app.id, compiled.definition),
    new Map(existing.map((row) => [row.modelKey, row.model])),
    input.migrationBackfills,
  );
  if (migration.summary) issues.push(...(await pendingMigrationIssues(tx, app)));
  issues.push(...migration.issues);
  return { ok: !issues.length, issues, migration: migration.summary, releaseKind };
}

async function pendingMigrationIssues(tx: DbExecutor, app: Pick<AppBuilderAppRow, 'id' | 'tenantId'>) {
  const [pending] = await tx
    .select({ id: appBuilderChanges.id })
    .from(appBuilderChanges)
    .where(
      and(
        eq(appBuilderChanges.appId, app.id),
        exactTenantCondition(appBuilderChanges.tenantId, app.tenantId),
        eq(appBuilderChanges.status, 'pending'),
      ),
    )
    .limit(1);
  return pending
    ? [{ path: 'models', code: 'pending_workflow_changes', message: '请先处理应用中的待审变更，再执行结构迁移' }]
    : [];
}
function formatIssuesMessage(issues: readonly { path: string; message: string }[]): string {
  const issue = issues[0];
  if (!issue) return '应用定义校验失败';
  const extra = issues.length > 1 ? `（共 ${issues.length} 个问题）` : '';
  return `应用定义校验失败：${issue.path} ${issue.message}${extra}`;
}

function mapPublishDdlError(error: unknown): never {
  const pgCode = (() => {
    let current: unknown = error;
    for (let depth = 0; current != null && depth < 5; depth++) {
      const code = (current as { code?: unknown }).code;
      if (typeof code === 'string') return code;
      current = (current as { cause?: unknown }).cause;
    }
    return undefined;
  })();
  if (pgCode === '23502') {
    throw new HTTPException(400, { message: '已有数据的模型新增必填字段需要回填能力，发布已拒绝' });
  }
  if (pgCode === '42P07' || pgCode === '42710' || pgCode === '42P06') {
    throw new HTTPException(409, { message: '发布时检测到运行时表结构冲突，请刷新后重试' });
  }
  if (pgCode === '55P03' || pgCode === '57014') {
    throw new HTTPException(409, { message: '迁移等待锁或执行超时，当前版本已保留，请稍后重试', cause: error });
  }
  throwAppBuilderPgError(error);
}

export async function publishAppBuilderApp(
  appId: number,
  input: PublishAppBuilderInput,
  task?: PublicationTask,
): Promise<AppBuilderApp> {
  const actorId = currentAuditUserId();
  const publisher = appBuilderPublishExecutor();
  if (!publisher) throw new HTTPException(503, { message: '应用发布连接尚未配置' });
  let committedExecutor: DbTransaction | undefined;
  const result = await publisher.transaction(async (tx) => {
    committedExecutor = tx;
    await configurePublicationTransaction(tx, task);
    const app = await loadVisibleAppRow(tx, appId, { forUpdate: true });
    const published = await getPublishedTaskResult(tx, app, task);
    if (published) return published;
    if (app.revision !== input.expectedRevision) {
      throw new HTTPException(409, { message: '应用草稿已更新，请刷新后重试发布' });
    }
    await applyAppBuilderFence(tx, app);

    const compiled = compileAppBuilderDefinition(app.draft);
    if (!compiled.ok) {
      throw new HTTPException(400, { message: formatIssuesMessage(compiled.issues) });
    }

    const existingRows = await loadExistingModelRows(tx, app);
    const existingByKey = new Map(existingRows.map((row) => [row.modelKey, row.model]));
    for (const row of existingRows) {
      if (!(await dynamicTableExists(tx, row.tableName))) {
        throw new HTTPException(409, {
          message: `模型「${row.modelKey}」的运行时数据表缺失，无法执行增量发布`,
        });
      }
    }

    const manifest = compileAppBuilderManifest(app.id, compiled.definition);
    const workflowIssues = await appBuilderWorkflowBindingIssues(tx, compiled.definition, app.tenantId);
    if (app.draftDelivery)
      workflowIssues.push(...(await appBuilderRoleBindingIssues(tx, compiled.definition, app.tenantId)));
    if (workflowIssues.length) throw new HTTPException(400, { message: formatIssuesMessage(workflowIssues) });
    const plan = await prepareAppBuilderMigration(tx, manifest, existingByKey, input.migrationBackfills);
    if (plan.issues.length) throw new HTTPException(400, { message: formatIssuesMessage(plan.issues) });
    if (plan.summary?.fingerprint !== input.migrationFingerprint) {
      throw new HTTPException(409, { message: '结构迁移计划尚未确认或已变化，请重新预检' });
    }
    if (plan.summary) {
      const pendingIssues = await pendingMigrationIssues(tx, app);
      if (pendingIssues.length) throw new HTTPException(409, { message: formatIssuesMessage(pendingIssues) });
    }
    const version = await nextAppBuilderRelease(tx, app);
    const recovery = await captureAppBuilderRecovery(tx, app, version, plan, existingByKey);
    try {
      await applyAppBuilderMigration(tx, plan);
    } catch (error) {
      mapPublishDdlError(error);
    }
    return persistAppBuilderRelease(tx, app, version, compiled.definition, manifest, existingRows, plan, {
      actorId,
      recovery,
      task,
      delivery: app.draftDelivery ?? undefined,
    });
  });
  if (committedExecutor) await flushTransactionEffects(committedExecutor);
  return result;
}

async function nextAppBuilderRelease(tx: DbTransaction, app: AppBuilderAppRow) {
  const [maxVersionRow] = await tx
    .select({ value: max(appBuilderReleases.version) })
    .from(appBuilderReleases)
    .where(and(eq(appBuilderReleases.appId, app.id), exactTenantCondition(appBuilderReleases.tenantId, app.tenantId)));
  return Number(maxVersionRow?.value ?? 0) + 1;
}

async function persistAppBuilderRelease(
  tx: DbTransaction,
  app: AppBuilderAppRow,
  version: number,
  definition: AppBuilderDefinition,
  manifest: AppBuilderCompiledManifest,
  existingRows: AppBuilderModelTableRow[],
  plan: PreparedAppBuilderMigration,
  details: {
    actorId: number | null;
    recovery?: AppBuilderRecoverySource[];
    restoredFrom?: number;
    task?: PublicationTask;
    delivery?: AppBuilderDelivery;
  },
) {
  const actorId = details.actorId;
  if (plan.removedModels.length) {
    await tx.delete(appBuilderModelTables).where(
      and(
        eq(appBuilderModelTables.appId, app.id),
        exactTenantCondition(appBuilderModelTables.tenantId, app.tenantId),
        inArray(
          appBuilderModelTables.modelKey,
          plan.removedModels.map((model) => model.key),
        ),
      ),
    );
  }

  for (const model of manifest.models) {
    const existing = existingRows.find((row) => row.modelKey === model.key);
    if (existing) {
      await tx
        .update(appBuilderModelTables)
        .set({ model, releaseVersion: version })
        .where(
          and(
            eq(appBuilderModelTables.id, existing.id),
            exactTenantCondition(appBuilderModelTables.tenantId, app.tenantId),
          ),
        );
    } else {
      await tx.insert(appBuilderModelTables).values({
        tenantId: app.tenantId,
        appId: app.id,
        modelKey: model.key,
        tableName: model.tableName,
        model,
        releaseVersion: version,
      });
    }
  }

  const checksum = createHash('sha256').update(JSON.stringify(definition)).digest('hex');
  await tx.insert(appBuilderReleases).values({
    tenantId: app.tenantId,
    appId: app.id,
    version,
    revision: app.revision,
    definition: definition,
    manifest,
    checksum,
    migration: plan.summary,
    recovery: details.recovery,
    restoredFrom: details.restoredFrom,
    publicationTaskId: details.task?.taskId,
    delivery: details.delivery,
  });

  const [updated] = await tx
    .update(appBuilderApps)
    .set({
      draft: definition,
      draftDelivery: details.delivery ?? null,
      activeVersion: version,
      revision: sql`${appBuilderApps.revision} + 1`,
    })
    .where(
      and(
        eq(appBuilderApps.id, app.id),
        eq(appBuilderApps.revision, app.revision),
        exactTenantCondition(appBuilderApps.tenantId, app.tenantId),
      ),
    )
    .returning();
  if (!updated) throw new HTTPException(409, { message: '应用草稿已更新，请刷新后重试发布' });

  await writeAppBuilderAudit(tx, {
    tenantId: app.tenantId,
    appId: app.id,
    actorId,
    event: details.restoredFrom ? 'app.release.restored' : 'app.release.published',
  });
  if (details.task) await assertCurrentTaskExecution(tx, details.task.taskId);
  return mapAppBuilderApp(updated);
}

export async function listAppBuilderReleases(appId: number): Promise<AppBuilderReleaseSummary[]> {
  const app = await loadVisibleAppRow(db, appId);
  const rows = await db
    .select({
      version: appBuilderReleases.version,
      revision: appBuilderReleases.revision,
      models: sql<AppBuilderDefinition['models']>`coalesce(${appBuilderReleases.definition}->'models', '[]'::jsonb)`,
      createdBy: appBuilderReleases.createdBy,
      createdAt: appBuilderReleases.createdAt,
      recoverable: sql<boolean>`coalesce(jsonb_array_length(${appBuilderReleases.recovery}), 0) > 0`,
      restoredFrom: appBuilderReleases.restoredFrom,
    })
    .from(appBuilderReleases)
    .where(and(eq(appBuilderReleases.appId, app.id), exactTenantCondition(appBuilderReleases.tenantId, app.tenantId)))
    .orderBy(asc(appBuilderReleases.version));
  let previousFingerprint: string | undefined;
  const mapped = rows.map((row) => {
    const models = row.models ?? [];
    const fingerprint = appBuilderStructureFingerprint(models);
    const kind = previousFingerprint !== undefined && fingerprint === previousFingerprint ? 'config' : 'structure';
    previousFingerprint = fingerprint;
    return mapAppBuilderReleaseSummary({
      version: row.version,
      revision: row.revision,
      publishedBy: row.createdBy ?? null,
      publishedAt: row.createdAt,
      recoverable: Boolean(row.recoverable),
      restoredFrom: row.restoredFrom,
      kind,
      modelCount: models.length,
      fieldCount: models.reduce((sum, model) => sum + (model.fields?.length ?? 0), 0),
    });
  });
  return mapped.reverse();
}

export async function getAppBuilderRelease(appId: number, version: number): Promise<AppBuilderRelease> {
  const app = await loadVisibleAppRow(db, appId);
  const [row] = await db
    .select()
    .from(appBuilderReleases)
    .where(
      and(
        eq(appBuilderReleases.appId, app.id),
        eq(appBuilderReleases.version, version),
        exactTenantCondition(appBuilderReleases.tenantId, app.tenantId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: '发布版本不存在' });
  const [previous] = await db
    .select({
      models: sql<AppBuilderDefinition['models']>`coalesce(${appBuilderReleases.definition}->'models', '[]'::jsonb)`,
    })
    .from(appBuilderReleases)
    .where(
      and(
        eq(appBuilderReleases.appId, app.id),
        lt(appBuilderReleases.version, row.version),
        exactTenantCondition(appBuilderReleases.tenantId, app.tenantId),
      ),
    )
    .orderBy(desc(appBuilderReleases.version))
    .limit(1);
  const fingerprint = appBuilderStructureFingerprint(row.definition.models);
  const kind =
    previous && appBuilderStructureFingerprint(previous.models ?? []) === fingerprint ? 'config' : 'structure';
  return mapAppBuilderRelease(row, kind);
}

async function loadRecoveryRelease(tx: DbTransaction, app: AppBuilderAppRow, version: number) {
  if (app.activeVersion !== version) throw new HTTPException(409, { message: '只能恢复当前生效版本的迁移恢复点' });
  const { release } = await loadActiveReleaseContext(tx, app);
  if (!release.recovery?.length) throw new HTTPException(404, { message: '该版本没有迁移恢复点' });
  if (stableStringify(app.draft) !== stableStringify(release.definition)) {
    throw new HTTPException(409, { message: '当前草稿有独立变更，请先处理或导出草稿再恢复' });
  }
  const [pending] = await pendingMigrationIssues(tx, app);
  if (pending) throw new HTTPException(409, { message: pending.message });
  await applyAppBuilderFence(tx, app);
  return release;
}

export async function previewAppBuilderRecovery(appId: number, version: number) {
  const publisher = appBuilderPublishExecutor();
  if (!publisher) throw new HTTPException(503, { message: '应用发布连接尚未配置' });
  return publisher.transaction(async (tx) => {
    const app = await loadVisibleAppRow(tx, appId, { forShare: true });
    const release = await loadRecoveryRelease(tx, app, version);
    return (await prepareAppBuilderRecovery(tx, app, release)).summary;
  });
}

export async function restoreAppBuilderRelease(
  appId: number,
  version: number,
  input: { expectedRevision: number; fingerprint: string },
  task?: PublicationTask,
) {
  const publisher = appBuilderPublishExecutor();
  if (!publisher) throw new HTTPException(503, { message: '应用发布连接尚未配置' });
  let committedExecutor: DbTransaction | undefined;
  const result = await publisher.transaction(async (tx) => {
    committedExecutor = tx;
    await configurePublicationTransaction(tx, task);
    const app = await loadVisibleAppRow(tx, appId, { forUpdate: true });
    const published = await getPublishedTaskResult(tx, app, task);
    if (published) return published;
    if (app.revision !== input.expectedRevision)
      throw new HTTPException(409, { message: '应用已更新，请重新预览恢复' });
    const release = await loadRecoveryRelease(tx, app, version);
    const recovery = await prepareAppBuilderRecovery(tx, app, release);
    if (recovery.summary.fingerprint !== input.fingerprint)
      throw new HTTPException(409, { message: '恢复范围已变化，请重新预览' });
    const compiled = compileAppBuilderDefinition(recovery.definition);
    if (!compiled.ok) throw new HTTPException(409, { message: formatIssuesMessage(compiled.issues) });
    const workflowIssues = await appBuilderWorkflowBindingIssues(tx, compiled.definition, app.tenantId);
    if (workflowIssues.length) throw new HTTPException(409, { message: formatIssuesMessage(workflowIssues) });
    const manifest = compileAppBuilderManifest(app.id, compiled.definition);
    const existing = await loadExistingModelRows(tx, app);
    const plan = await prepareAppBuilderMigration(
      tx,
      manifest,
      new Map(existing.map(({ modelKey, model }) => [modelKey, model])),
    );
    if (plan.issues.length) throw new HTTPException(409, { message: formatIssuesMessage(plan.issues) });
    try {
      await applyAppBuilderMigration(tx, plan, () => restoreAppBuilderRows(tx, app, version, recovery, plan.target));
    } catch (error) {
      mapPublishDdlError(error);
    }
    return persistAppBuilderRelease(
      tx,
      app,
      await nextAppBuilderRelease(tx, app),
      compiled.definition,
      manifest,
      existing,
      plan,
      { actorId: currentAuditUserId(), restoredFrom: version, task },
    );
  });
  if (committedExecutor) await flushTransactionEffects(committedExecutor);
  return result;
}

export async function activateAppBuilderRelease(appId: number, version: number, input: PublishAppBuilderInput) {
  return db.transaction(async (tx) => {
    const app = await loadVisibleAppRow(tx, appId, { forUpdate: true });
    if (app.revision !== input.expectedRevision) {
      throw new HTTPException(409, { message: '应用已更新，请刷新后重试' });
    }
    if (app.activeVersion === version) return mapAppBuilderApp(app);
    const [cutoff] = await tx
      .select({ version: max(appBuilderReleases.version) })
      .from(appBuilderReleases)
      .where(
        and(
          eq(appBuilderReleases.appId, app.id),
          exactTenantCondition(appBuilderReleases.tenantId, app.tenantId),
          isNotNull(appBuilderReleases.migration),
        ),
      );
    if (version < Number(cutoff?.version ?? 0)) {
      throw new HTTPException(409, { message: '该版本早于最近一次破坏性迁移，无法直接激活' });
    }
    const { manifest } = await loadActiveReleaseContext(tx, { ...app, activeVersion: version });
    const deployed = new Map((await loadExistingModelRows(tx, app)).map((row) => [row.modelKey, row.model]));
    for (const model of manifest.models) {
      const current = deployed.get(model.key);
      if (!current || !(await dynamicTableExists(tx, model.tableName))) {
        throw new HTTPException(409, { message: `模型「${model.label}」的数据表不可用` });
      }
      const previousFields = new Set(model.fields.map((field) => field.key));
      const currentFields = new Map(current.fields.map((field) => [field.key, field]));
      if (
        model.fields.some(
          (field) =>
            !currentFields.has(field.key) || fieldSignature(currentFields.get(field.key)!) !== fieldSignature(field),
        )
      ) {
        throw new HTTPException(409, { message: `模型「${model.label}」的历史字段已与数据库结构不兼容` });
      }
      if (current.fields.some((field) => field.required && !previousFields.has(field.key))) {
        throw new HTTPException(409, { message: `模型「${model.label}」含旧版本无法填写的必填字段` });
      }
    }
    const [activated] = await tx
      .update(appBuilderApps)
      .set({ activeVersion: version, revision: sql`${appBuilderApps.revision} + 1` })
      .where(and(eq(appBuilderApps.id, app.id), exactTenantCondition(appBuilderApps.tenantId, app.tenantId)))
      .returning();
    await writeAppBuilderAudit(tx, {
      appId,
      tenantId: app.tenantId,
      actorId: currentAuditUserId(),
      event: 'app.release.activated',
    });
    return mapAppBuilderApp(requireRow(activated, '应用不存在'));
  });
}
