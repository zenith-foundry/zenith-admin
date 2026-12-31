/**
 * 应用搭建平台设计态服务：应用草稿（expectedRevision 乐观锁）、静态校验、不可变发布版本
 * 与受控物理表迁移。发布全程在同一事务内完成：锁应用行 → 校验 → DDL → 注册表 →
 * 版本行 → 原子切换 activeVersion → 审计；任一步失败全部回滚，不留下候选版本的部分表结构。
 */
import { createHash } from 'node:crypto';
import { HTTPException } from 'hono/http-exception';
import { and, asc, desc, eq, inArray, isNotNull, max, sql } from 'drizzle-orm';
import type { QueryOutputOf } from '@zenith/shared/core';
import {
  appBuilderDefinitionSchema,
  compileAppBuilderDefinition,
  type AppBuilderApp,
  type AppBuilderDefinition,
  type AppBuilderModel,
  type AppBuilderRelease,
  type AppBuilderRuntime,
  type AppBuilderRuntimeApp,
  type CreateAppBuilderAppInput,
  type PublishAppBuilderInput,
  type SaveAppBuilderDraftInput,
  type ValidateAppBuilderDraftInput,
  type AppBuilderValidationResult,
  appBuilderContract,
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
  type AppBuilderCompiledModel,
  type AppBuilderModelTableRow,
  type AppBuilderReleaseRow,
  type AppBuilderRecoverySource,
} from '../../db/schema';
import { currentAuditUserId } from '../../lib/audit-context';
import { currentUser } from '../../lib/context';
import { requireRow } from '../../lib/db-assert';
import { rethrowPgUniqueViolation } from '../../lib/db-errors';
import { formatDateTime, formatTimestamps } from '../../lib/datetime';
import { listRows } from '../../lib/list-query';
import { flushTransactionEffects } from '../../lib/transaction-effects';
import { exactTenantCondition, currentCreateTenantId, tenantScope } from '../../lib/tenant';
import { buildWhere, keywordCondition } from '../../lib/where-helpers';
import { compileAppBuilderManifest, fieldSignature } from './app-builder-compiler';
import {
  actorFromUser,
  matchingModelPolicies,
  resolveEffectiveReadFields,
  resolveEffectiveWriteFields,
  type AppBuilderActor,
} from './app-builder-authorization';
import { dynamicTableExists, throwAppBuilderPgError } from './app-builder-runtime-sql';
import { writeAppBuilderAudit } from './app-builder-audit';
import {
  applyAppBuilderMigration,
  prepareAppBuilderMigration,
  type PreparedAppBuilderMigration,
} from './app-builder-migration';
import { captureAppBuilderRecovery, prepareAppBuilderRecovery, restoreAppBuilderRows } from './app-builder-recovery';
import { stableStringify } from '@zenith/shared/core';
import { appBuilderWorkflowBindingIssues } from './app-builder-workflow-definitions';

export interface AppBuilderRuntimeReleaseContext {
  readonly app: AppBuilderAppRow;
  readonly release: AppBuilderReleaseRow;
  readonly manifest: AppBuilderCompiledManifest;
  readonly modelsByKey: ReadonlyMap<string, AppBuilderCompiledModel>;
}

export interface AppBuilderTransactionContext extends AppBuilderRuntimeReleaseContext {
  readonly tx: DbTransaction;
  readonly actor: AppBuilderActor;
  readonly departmentId: number | null;
}

export function mapAppBuilderApp(row: AppBuilderAppRow): AppBuilderApp {
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    draft: row.draft,
    revision: row.revision,
    activeVersion: row.activeVersion,
    ...formatTimestamps(row),
  };
}

export function mapAppBuilderRelease(row: AppBuilderReleaseRow): AppBuilderRelease {
  return {
    version: row.version,
    revision: row.revision,
    definition: row.definition,
    publishedBy: row.createdBy ?? null,
    publishedAt: formatDateTime(row.createdAt),
    migration: row.migration ?? undefined,
    recoverable: !!row.recovery?.length,
    restoredFrom: row.restoredFrom,
  };
}

export function currentAppBuilderActor(): AppBuilderActor {
  return actorFromUser(currentUser());
}

function resolveActor(actor?: AppBuilderActor): AppBuilderActor {
  return actor ?? currentAppBuilderActor();
}

/** 读取当前用户部门（仅 department 范围策略需要；调用方应在事务内复用结果）。 */
export async function resolveActorDepartmentId(executor: DbExecutor, actor: AppBuilderActor): Promise<number | null> {
  if (actor.departmentId !== undefined) return actor.departmentId;
  if (!Number.isInteger(actor.userId) || actor.userId <= 0) return null;
  const rows = await executor.execute(
    sql`SELECT "department_id" AS "departmentId" FROM "users" WHERE "id" = ${actor.userId} LIMIT 1`,
  );
  const row = (rows as unknown as Array<{ departmentId: number | null }>)[0];
  return row?.departmentId ?? null;
}

/** 按当前请求租户范围读取可见应用；`forUpdate` 时锁行用于发布 / 草稿并发保护。 */
export async function loadVisibleAppRow(
  executor: DbExecutor,
  appId: number,
  options: { readonly forUpdate?: boolean; readonly forShare?: boolean } = {},
): Promise<AppBuilderAppRow> {
  const where = buildWhere(eq(appBuilderApps.id, appId), tenantScope(appBuilderApps));
  const query = executor.select().from(appBuilderApps).where(where);
  const locked = options.forUpdate ? query.for('update') : options.forShare ? query.for('share') : query;
  const rows = await locked.limit(1);
  return requireRow(rows[0], '应用不存在');
}

/** 在已开启的事务内写入租户 + app 双 fence（事务级 set_config）。 */
export async function applyAppBuilderFence(
  tx: DbTransaction,
  app: Pick<AppBuilderAppRow, 'id' | 'tenantId'>,
): Promise<void> {
  const tenantId = app.tenantId === null ? '' : String(app.tenantId);
  await tx.execute(
    sql`select set_config('app.app_builder_app_id', ${String(app.id)}, true), set_config('app.app_builder_tenant_id', ${tenantId}, true)`,
  );
}

export function getRuntimeModel(
  modelsByKey: ReadonlyMap<string, AppBuilderCompiledModel>,
  modelKey: string,
): AppBuilderCompiledModel {
  const model = modelsByKey.get(modelKey);
  if (!model) throw new HTTPException(404, { message: `模型「${modelKey}」不存在` });
  return model;
}

export async function loadActiveReleaseContext(
  executor: DbExecutor,
  app: AppBuilderAppRow,
): Promise<AppBuilderRuntimeReleaseContext> {
  if (app.activeVersion === null) {
    throw new HTTPException(409, { message: '应用尚未发布，请先发布版本' });
  }
  const [release] = await executor
    .select()
    .from(appBuilderReleases)
    .where(
      and(
        eq(appBuilderReleases.appId, app.id),
        eq(appBuilderReleases.version, app.activeVersion),
        exactTenantCondition(appBuilderReleases.tenantId, app.tenantId),
      ),
    )
    .limit(1);
  const row = requireRow(release, '应用当前发布版本不存在');
  const manifest = row.manifest;
  const modelsByKey = new Map(manifest.models.map((model) => [model.key, model]));
  return { app, release: row, manifest, modelsByKey };
}

/** 阶段 4 及核心运行时共用：打开事务 → 可见 app → fence → 生效版本 → actor 部门。 */
export async function withAppBuilderRuntimeTransaction<T>(
  appId: number,
  fn: (ctx: AppBuilderTransactionContext) => Promise<T>,
  options: {
    readonly actor?: AppBuilderActor;
    readonly lockApp?: boolean;
    readonly modelKey?: string;
  } = {},
): Promise<T> {
  return db.transaction(async (tx) => {
    const app = await loadVisibleAppRow(tx, appId, { forUpdate: options.lockApp, forShare: !options.lockApp });
    await applyAppBuilderFence(tx, app);
    const releaseContext = await loadActiveReleaseContext(tx, app);
    const actor = resolveActor(options.actor);
    const departmentId = await resolveActorDepartmentId(tx, actor);
    return fn({ tx, ...releaseContext, actor, departmentId });
  });
}

/** 阶段 4 建议入口：按 app + model + 可选 record 打开带 fence 的事务上下文。 */
export async function withAppBuilderRecordTransaction<T>(
  appId: number,
  modelKey: string,
  _recordId: number | null,
  fn: (
    ctx: AppBuilderTransactionContext & {
      readonly model: AppBuilderCompiledModel;
      readonly recordId: number | null;
    },
  ) => Promise<T>,
  options: { readonly actor?: AppBuilderActor; readonly lockApp?: boolean } = {},
): Promise<T> {
  return withAppBuilderRuntimeTransaction(
    appId,
    async (ctx) => {
      const model = getRuntimeModel(ctx.modelsByKey, modelKey);
      return fn({ ...ctx, model, recordId: _recordId });
    },
    { ...options, modelKey },
  );
}

export async function listAppBuilderApps(
  q: QueryOutputOf<typeof appBuilderContract.list>,
): Promise<{ list: AppBuilderApp[]; total: number; page: number; pageSize: number }> {
  const where = buildWhere(
    tenantScope(appBuilderApps),
    keywordCondition(q.search, [appBuilderApps.key, appBuilderApps.name]),
  );
  return listRows({
    page: q.page,
    pageSize: q.pageSize,
    table: appBuilderApps,
    where,
    orderBy: [desc(appBuilderApps.id)],
    map: mapAppBuilderApp,
  });
}

export async function createAppBuilderApp(input: CreateAppBuilderAppInput): Promise<AppBuilderApp> {
  const draftResult = appBuilderDefinitionSchema.safeParse(input.draft ?? { schemaVersion: 1, models: [] });
  if (!draftResult.success) {
    const issue = draftResult.error.issues[0];
    throw new HTTPException(400, { message: issue?.message ?? '应用定义格式不正确' });
  }
  const tenantId = currentCreateTenantId();
  const actorId = currentAuditUserId();
  try {
    return await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(appBuilderApps)
        .values({
          tenantId,
          key: input.key,
          name: input.name,
          draft: draftResult.data,
          revision: 1,
          activeVersion: null,
        })
        .returning();
      const created = requireRow(row, '应用创建失败');
      await writeAppBuilderAudit(tx, {
        tenantId,
        appId: created.id,
        actorId,
        event: 'app.created',
      });
      return mapAppBuilderApp(created);
    });
  } catch (error) {
    rethrowPgUniqueViolation(error, '应用键已存在');
  }
}

export async function getAppBuilderApp(appId: number): Promise<AppBuilderApp> {
  const row = await loadVisibleAppRow(db, appId);
  return mapAppBuilderApp(row);
}

export async function saveAppBuilderDraft(appId: number, input: SaveAppBuilderDraftInput): Promise<AppBuilderApp> {
  const parsedDraft = appBuilderDefinitionSchema.safeParse(input.draft);
  if (!parsedDraft.success) {
    throw new HTTPException(400, { message: parsedDraft.error.issues[0]?.message ?? '草稿格式不正确' });
  }
  const actorId = currentAuditUserId();
  return db.transaction(async (tx) => {
    const app = await loadVisibleAppRow(tx, appId);
    if (app.revision !== input.expectedRevision) {
      throw new HTTPException(409, { message: '应用草稿已被更新，请刷新后重试' });
    }
    const [updated] = await tx
      .update(appBuilderApps)
      .set({ draft: parsedDraft.data, revision: sql`${appBuilderApps.revision} + 1` })
      .where(
        and(
          eq(appBuilderApps.id, appId),
          eq(appBuilderApps.revision, input.expectedRevision),
          exactTenantCondition(appBuilderApps.tenantId, app.tenantId),
        ),
      )
      .returning();
    if (!updated) throw new HTTPException(409, { message: '应用草稿已被更新，请刷新后重试' });
    await writeAppBuilderAudit(tx, {
      tenantId: app.tenantId,
      appId: app.id,
      actorId,
      event: 'app.draft.saved',
    });
    return mapAppBuilderApp(updated);
  });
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
    await applyAppBuilderFence(tx, app);
    const compiled = compileAppBuilderDefinition(input.definition === undefined ? app.draft : input.definition);
    if (!compiled.ok) return { ok: false, issues: [...compiled.issues] };
    const existing = await loadExistingModelRows(tx, app);
    const issues = await appBuilderWorkflowBindingIssues(tx, compiled.definition, app.tenantId);
    for (const row of existing) {
      if (!(await dynamicTableExists(tx, row.tableName))) {
        issues.push({ path: `models.${row.modelKey}`, code: 'physical_table_missing', message: '模型数据表缺失' });
      }
    }
    if (issues.length) return { ok: false, issues };
    const migration = await prepareAppBuilderMigration(
      tx,
      compileAppBuilderManifest(app.id, compiled.definition),
      new Map(existing.map((row) => [row.modelKey, row.model])),
      input.migrationBackfills,
    );
    if (migration.summary) issues.push(...(await pendingMigrationIssues(tx, app)));
    issues.push(...migration.issues);
    return { ok: !issues.length, issues, migration: migration.summary };
  });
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
    throw new HTTPException(409, { message: '迁移等待锁或执行超时，当前版本已保留，请稍后重试' });
  }
  throwAppBuilderPgError(error);
}

export async function publishAppBuilderApp(appId: number, input: PublishAppBuilderInput): Promise<AppBuilderApp> {
  const actorId = currentAuditUserId();
  const publisher = appBuilderPublishExecutor();
  if (!publisher) throw new HTTPException(503, { message: '应用发布连接尚未配置' });
  let committedExecutor: DbTransaction | undefined;
  const result = await publisher.transaction(async (tx) => {
    committedExecutor = tx;
    await tx.execute(sql`SET LOCAL lock_timeout = '5s'`);
    await tx.execute(sql`SET LOCAL statement_timeout = '20s'`);
    await tx.execute(sql`SET LOCAL standard_conforming_strings = on`);
    const app = await loadVisibleAppRow(tx, appId, { forUpdate: true });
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
  details: { actorId: number | null; recovery?: AppBuilderRecoverySource[]; restoredFrom?: number },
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
  });

  const [updated] = await tx
    .update(appBuilderApps)
    .set({ draft: definition, activeVersion: version, revision: sql`${appBuilderApps.revision} + 1` })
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
  return mapAppBuilderApp(updated);
}

export async function listAppBuilderReleases(appId: number): Promise<AppBuilderRelease[]> {
  const app = await loadVisibleAppRow(db, appId);
  const rows = await db
    .select()
    .from(appBuilderReleases)
    .where(and(eq(appBuilderReleases.appId, app.id), exactTenantCondition(appBuilderReleases.tenantId, app.tenantId)))
    .orderBy(desc(appBuilderReleases.version));
  return rows.map(mapAppBuilderRelease);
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
) {
  const publisher = appBuilderPublishExecutor();
  if (!publisher) throw new HTTPException(503, { message: '应用发布连接尚未配置' });
  let committedExecutor: DbTransaction | undefined;
  const result = await publisher.transaction(async (tx) => {
    committedExecutor = tx;
    await tx.execute(sql`SET LOCAL lock_timeout = '5s'`);
    await tx.execute(sql`SET LOCAL statement_timeout = '20s'`);
    await tx.execute(sql`SET LOCAL standard_conforming_strings = on`);
    const app = await loadVisibleAppRow(tx, appId, { forUpdate: true });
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
      { actorId: currentAuditUserId(), restoredFrom: version },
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

function filterRuntimeModel(
  model: AppBuilderDefinition['models'][number],
  compiled: AppBuilderCompiledModel,
  actor: AppBuilderActor,
  modelsByKey: ReadonlyMap<string, AppBuilderCompiledModel>,
): AppBuilderModel | null {
  const policies = matchingModelPolicies(compiled, actor);
  if (policies.length === 0) return null;
  const readFields = resolveEffectiveReadFields(compiled, actor, modelsByKey);
  const createFields = resolveEffectiveWriteFields(compiled, actor, 'create');
  const updateFields = resolveEffectiveWriteFields(compiled, actor, 'update');
  const writeFields = new Set([...createFields, ...updateFields]);
  const operations = new Set(policies.flatMap((policy) => policy.operations));
  return {
    ...model,
    fields: model.fields.filter((field) => readFields.has(field.key) || writeFields.has(field.key)),
    policies: policies.map((policy) => ({
      ...policy,
      readFields: policy.readFields.filter((field) => readFields.has(field)),
      writeFields: policy.writeFields.filter((field) => writeFields.has(field)),
    })),
    views: model.views.map(({ columns, filters, sort, ...view }) => ({
      ...view,
      columns: columns.filter((field) => readFields.has(field)),
      filters: filters.filter((field) => readFields.has(field)),
      ...(sort && readFields.has(sort.field) ? { sort } : {}),
    })),
    actions: model.actions.flatMap((action) => {
      if (!operations.has(action.kind)) return [];
      const fields = action.fields.filter((field) => updateFields.has(field));
      return action.kind === 'archive' || fields.length ? [{ ...action, fields }] : [];
    }),
  };
}

export async function getAppBuilderRuntime(appId: number): Promise<AppBuilderRuntime> {
  const app = await loadVisibleAppRow(db, appId);
  const { release, modelsByKey } = await loadActiveReleaseContext(db, app);
  const actor = currentAppBuilderActor();
  const models: AppBuilderModel[] = [];
  for (const model of release.definition.models) {
    const compiled = modelsByKey.get(model.key);
    if (!compiled) continue;
    const filtered = filterRuntimeModel(model, compiled, actor, modelsByKey);
    if (filtered) models.push(filtered);
  }
  if (!models.length) throw new HTTPException(404, { message: '应用不存在或当前角色无法访问' });
  return { appId: app.id, appName: app.name, version: release.version, models };
}

/** 仅运行权限用户的已发布应用目录：只返回命中当前 actor 策略的应用摘要。 */
export async function listAppBuilderRuntimeApps(): Promise<AppBuilderRuntimeApp[]> {
  const actor = currentAppBuilderActor();
  const apps = await db
    .select({
      id: appBuilderApps.id,
      key: appBuilderApps.key,
      name: appBuilderApps.name,
      activeVersion: appBuilderApps.activeVersion,
      tenantId: appBuilderApps.tenantId,
    })
    .from(appBuilderApps)
    .where(buildWhere(tenantScope(appBuilderApps), isNotNull(appBuilderApps.activeVersion)))
    .orderBy(asc(appBuilderApps.name), asc(appBuilderApps.id));
  if (apps.length === 0) return [];
  const releases = await db
    .select({
      appId: appBuilderReleases.appId,
      version: appBuilderReleases.version,
      tenantId: appBuilderReleases.tenantId,
      manifest: appBuilderReleases.manifest,
    })
    .from(appBuilderReleases)
    .where(
      inArray(
        appBuilderReleases.appId,
        apps.map((app) => app.id),
      ),
    );
  const releasesByKey = new Map(releases.map((release) => [`${release.appId}:${release.version}`, release]));
  const result: AppBuilderRuntimeApp[] = [];
  for (const app of apps) {
    if (app.activeVersion === null) continue;
    const release = releasesByKey.get(`${app.id}:${app.activeVersion}`);
    if (!release || release.tenantId !== app.tenantId) continue;
    const matched = release.manifest.models.some((model) => matchingModelPolicies(model, actor).length > 0);
    if (!matched) continue;
    result.push({ id: app.id, key: app.key, name: app.name, version: app.activeVersion });
  }
  return result;
}
