import { createHash } from 'node:crypto';
import {
  APP_BUILDER_PUBLICATION_TASK,
  appBuilderContract,
  type AppBuilderPublicationInput,
} from '@zenith/shared/app-builder';
import { stableStringify, type QueryOutputOf } from '@zenith/shared/core';
import { ASYNC_TASK_ACTIVE_STATUSES } from '@zenith/shared/tasks';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { db } from '../../db';
import { withSystemDbScope } from '../../db/scope';
import { appBuilderPublicationInputs, asyncTasks, roles, userRoles, users } from '../../db/schema';
import { currentUserOrNull, hasPermission, runWithCurrentUser } from '../../lib/context';
import { getPgErrorCode } from '../../lib/db-errors';
import { buildListResult } from '../../lib/list-query';
import {
  mapAsyncTask,
  persistAsyncTask,
  registerTaskHandler,
  TaskCancelledError,
  TaskExecutionLostError,
  TaskNonRetryableError,
  type TaskRunContext,
} from '../../lib/task-center';
import { exactTenantCondition, isPlatformAdmin } from '../../lib/tenant';
import { withPagination } from '../../lib/where-helpers';
import { publishAppBuilderApp, restoreAppBuilderRelease } from './app-builder-publication.service';
import { loadVisibleAppRow } from './app-builder.service';

function publicationWhere(app: { id: number; tenantId: number | null }) {
  return and(
    eq(asyncTasks.taskType, APP_BUILDER_PUBLICATION_TASK),
    exactTenantCondition(asyncTasks.tenantId, app.tenantId),
    sql`${asyncTasks.payload}->>'appId' = ${String(app.id)}`,
  );
}

async function getRunningPublication(
  tx: Pick<typeof db, 'select'>,
  app: { id: number; tenantId: number | null },
  dedupeKey: string,
) {
  const [task] = await tx
    .select()
    .from(asyncTasks)
    .where(and(publicationWhere(app), inArray(asyncTasks.status, ASYNC_TASK_ACTIVE_STATUSES)))
    .limit(1);
  if (!task) return undefined;
  if (task.dedupeKey === dedupeKey) return mapAsyncTask(task);
  throw new HTTPException(409, { message: '应用已有发布或恢复任务，请等待当前任务结束' });
}

export async function submitAppBuilderPublication(appId: number, input: AppBuilderPublicationInput) {
  const dedupeKey = `app-builder:${appId}:${createHash('sha256').update(stableStringify(input)).digest('hex')}`;
  return db.transaction(async (tx) => {
    const visible = await loadVisibleAppRow(tx, appId);
    const running = await getRunningPublication(tx, visible, dedupeKey);
    if (running) return running;
    const app = await loadVisibleAppRow(tx, appId, { forUpdate: true });
    const admitted = await getRunningPublication(tx, app, dedupeKey);
    if (admitted) return admitted;
    if (app.revision !== input.expectedRevision)
      throw new HTTPException(409, { message: '草稿已发生变化，请重新预检' });
    const task = await persistAsyncTask(tx, {
      taskType: APP_BUILDER_PUBLICATION_TASK,
      title: `${app.name} · ${input.kind === 'restore' ? '恢复数据' : '发布版本'}`,
      payload: { appId, kind: input.kind },
      tenantId: app.tenantId,
      dedupeKey,
    });
    await tx
      .insert(appBuilderPublicationInputs)
      .values({ tenantId: app.tenantId, appId, taskId: task.id, input })
      .onConflictDoNothing();
    return mapAsyncTask(task);
  });
}

export async function listAppBuilderPublicationTasks(
  appId: number,
  query: QueryOutputOf<typeof appBuilderContract.publicationTasks>,
) {
  const app = await loadVisibleAppRow(db, appId);
  const where = publicationWhere(app);
  return buildListResult({
    ...query,
    count: () => db.$count(asyncTasks, where),
    rows: () =>
      withPagination(
        db.select().from(asyncTasks).where(where).orderBy(desc(asyncTasks.id)).$dynamic(),
        query.page,
        query.pageSize,
      ),
    map: mapAsyncTask,
  });
}

async function runPublication(ctx: TaskRunContext) {
  const actor = currentUserOrNull();
  const [user] = actor
    ? await withSystemDbScope('app-builder-publication-actor', () =>
        db
          .select({ id: users.id })
          .from(users)
          .where(
            and(
              eq(users.id, actor.userId),
              eq(users.status, 'enabled'),
              exactTenantCondition(users.tenantId, actor.tenantId),
            ),
          ),
      )
    : [];
  if (!actor || !user) throw new TaskNonRetryableError('提交人已停用或已不存在');
  const activeRoles = await withSystemDbScope('app-builder-publication-roles', () =>
    db
      .select({ code: roles.code })
      .from(userRoles)
      .innerJoin(
        roles,
        and(
          eq(roles.id, userRoles.roleId),
          eq(roles.status, 'enabled'),
          exactTenantCondition(roles.tenantId, actor.tenantId),
        ),
      )
      .where(and(eq(userRoles.userId, actor.userId), exactTenantCondition(userRoles.tenantId, actor.tenantId))),
  );
  const principal = { ...actor, roles: activeRoles.map(({ code }) => code) };
  return runWithCurrentUser(
    isPlatformAdmin(principal) ? { ...principal, viewingTenantId: ctx.tenantId } : principal,
    async () => {
      if (!(await hasPermission('app-builder:design:manage')))
        throw new TaskNonRetryableError('提交人已失去应用设计权限');
      const [job] = await db
        .select()
        .from(appBuilderPublicationInputs)
        .where(
          and(
            eq(appBuilderPublicationInputs.taskId, ctx.taskId),
            exactTenantCondition(appBuilderPublicationInputs.tenantId, ctx.tenantId),
          ),
        );
      if (!job) throw new TaskNonRetryableError('发布请求不存在');
      const { cancelRequested } = await ctx.progress({ note: '校验草稿、锁定应用并执行事务迁移', total: null });
      if (cancelRequested) throw new TaskCancelledError('发布任务已取消');
      const task = { taskId: ctx.taskId, tenantId: ctx.tenantId };
      try {
        const released =
          job.input.kind === 'restore'
            ? await restoreAppBuilderRelease(job.appId, job.input.version, job.input, task)
            : await publishAppBuilderApp(job.appId, job.input, task);
        return { appId: job.appId, version: released.activeVersion, kind: job.input.kind };
      } catch (error) {
        if (error instanceof TaskExecutionLostError) throw error;
        const retryable = ['55P03', '57014', '40P01', '40001'].includes(getPgErrorCode(error) ?? '');
        if (error instanceof HTTPException && error.status < 500 && !retryable)
          throw new TaskNonRetryableError(error.message);
        throw new Error(
          retryable ? '发布事务等待锁或执行超时，当前版本已保留' : '发布暂时失败，请检查数据库连接和发布执行日志',
        );
      }
    },
  );
}

export function registerAppBuilderPublicationTasks() {
  registerTaskHandler({
    taskType: APP_BUILDER_PUBLICATION_TASK,
    title: '应用发布与恢复',
    module: '应用搭建',
    lane: 'batch',
    executionTimeoutMs: 360_000,
    maxAttempts: 3,
    retryDelayMs: 5000,
    run: runPublication,
  });
}
