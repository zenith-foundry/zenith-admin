import { HTTPException } from 'hono/http-exception';
import { and, asc, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { stableStringify, type QueryOutputOf } from '@zenith/shared/core';
import {
  appBuilderDefinitionSchema,
  type AppBuilderApp,
  type AppBuilderDefinition,
  type AppBuilderModel,
  type AppBuilderRelease,
  type AppBuilderRuntime,
  type AppBuilderRuntimeApp,
  type CreateAppBuilderAppInput,
  type SaveAppBuilderDraftInput,
  appBuilderContract,
} from '@zenith/shared/app-builder';
import { db } from '../../db';
import type { DbExecutor, DbTransaction } from '../../db/types';
import {
  appBuilderApps,
  appBuilderReleases,
  type AppBuilderAppRow,
  type AppBuilderCompiledManifest,
  type AppBuilderCompiledModel,
  type AppBuilderReleaseRow,
} from '../../db/schema';
import { currentAuditUserId } from '../../lib/audit-context';
import { currentUser } from '../../lib/context';
import { requireRow } from '../../lib/db-assert';
import { rethrowPgUniqueViolation } from '../../lib/db-errors';
import { formatDateTime, formatTimestamps } from '../../lib/datetime';
import { listRows } from '../../lib/list-query';
import { exactTenantCondition, currentCreateTenantId, tenantScope } from '../../lib/tenant';
import { buildWhere, keywordCondition } from '../../lib/where-helpers';
import {
  actorFromUser,
  matchingModelPolicies,
  resolveEffectiveReadFields,
  resolveEffectiveWriteFields,
  type AppBuilderActor,
} from './app-builder-authorization';
import { writeAppBuilderAudit } from './app-builder-audit';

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
    delivery: row.delivery ?? undefined,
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
      .set({
        draft: parsedDraft.data,
        revision: sql`${appBuilderApps.revision} + 1`,
        draftDelivery:
          app.draftDelivery && stableStringify(app.draft) === stableStringify(parsedDraft.data)
            ? app.draftDelivery
            : null,
      })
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
