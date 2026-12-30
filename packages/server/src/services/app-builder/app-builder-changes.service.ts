import type {
  AppBuilderPendingChange,
  AppBuilderRecord,
  DecideAppBuilderChangeInput,
} from '@zenith/shared/app-builder';
import { and, desc, sql, type SQL } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { appBuilderChanges, type AppBuilderCompiledModel } from '../../db/schema';
import { buildListResult } from '../../lib/list-query';
import { withPagination } from '../../lib/where-helpers';
import {
  changeInApp,
  finishAppBuilderChange,
  loadAppBuilderChange,
  presentAppBuilderChange,
  type AppBuilderChangeRow,
} from './app-builder-change-store';
import {
  baseMetadataScopeSql,
  effectiveReadFieldPredicateSql,
  executeRows,
  operationScopePredicateSql,
  tableRef,
} from './app-builder-runtime-sql';
import { applyApprovedChangeInTransaction } from './app-builder-runtime.service';
import { withAppBuilderRuntimeTransaction, type AppBuilderTransactionContext } from './app-builder.service';

function scopeForChangeRow(ctx: AppBuilderTransactionContext, model: AppBuilderCompiledModel, recordId: SQL) {
  const { actor, departmentId, app } = ctx;
  const read = operationScopePredicateSql(model, actor, 'read', departmentId);
  return sql`"id" = ${recordId} AND ${baseMetadataScopeSql(app)} AND (${read})`;
}

/** Changes remain visible only while their source record is visible in the active release. */
function visibleChangeInModel(ctx: AppBuilderTransactionContext, model: AppBuilderCompiledModel) {
  const { actor, departmentId } = ctx;
  const approval = operationScopePredicateSql(model, actor, 'approve', departmentId);
  return sql`(${appBuilderChanges.model} = ${model.key} AND EXISTS (
    SELECT 1 FROM ${tableRef(model.tableName)}
    WHERE ${scopeForChangeRow(ctx, model, sql`${appBuilderChanges.recordId}`)}
      AND (${appBuilderChanges.requestedBy} = ${actor.userId} OR (${approval}))
  ))`;
}

export async function presentVisibleAppBuilderChange(
  ctx: AppBuilderTransactionContext,
  row: AppBuilderChangeRow,
): Promise<AppBuilderPendingChange> {
  const model = ctx.modelsByKey.get(row.model);
  if (!model) return presentAppBuilderChange(row, new Set());
  const fields = Object.keys(row.values);
  if (fields.length === 0) return presentAppBuilderChange(row, new Set());
  const readable = fields.map((fieldKey) =>
    effectiveReadFieldPredicateSql({
      model,
      modelsByKey: ctx.modelsByKey,
      actor: ctx.actor,
      departmentId: ctx.departmentId,
      fieldKey,
    }),
  );
  const [rowProjection] = await executeRows<{ permissions: boolean[] }>(
    ctx.tx,
    sql`
    SELECT ARRAY[${sql.join(readable, sql`, `)}] AS permissions
    FROM ${tableRef(model.tableName)}
    WHERE ${scopeForChangeRow(ctx, model, sql`${row.recordId}`)}
  `,
  );
  return presentAppBuilderChange(row, new Set(fields.filter((_, index) => rowProjection?.permissions[index])));
}

export async function listAppBuilderChanges(appId: number, page: number, pageSize: number) {
  return withAppBuilderRuntimeTransaction(appId, (ctx) => {
    const { tx, app, manifest } = ctx;
    const models = manifest.models.map((model) => visibleChangeInModel(ctx, model));
    const where = and(
      changeInApp(app.id, app.tenantId),
      models.length ? sql`(${sql.join(models, sql` OR `)})` : sql`false`,
    );
    return buildListResult({
      page,
      pageSize,
      count: () => tx.$count(appBuilderChanges, where),
      rows: () =>
        withPagination(
          tx.select().from(appBuilderChanges).where(where).orderBy(desc(appBuilderChanges.id)).$dynamic(),
          page,
          pageSize,
        ),
      map: (change) => presentVisibleAppBuilderChange(ctx, change),
    });
  });
}

export async function assertAppBuilderApprover(ctx: AppBuilderTransactionContext, change: AppBuilderChangeRow) {
  const model = ctx.modelsByKey.get(change.model);
  if (!model || change.requestedBy === ctx.actor.userId) {
    throw new HTTPException(403, { message: '当前用户无权审批此变更' });
  }
  const approval = operationScopePredicateSql(model, ctx.actor, 'approve', ctx.departmentId);
  const [row] = await executeRows<{ id: number; revision: number; archived: boolean }>(
    ctx.tx,
    sql`
    SELECT "id", "revision", "archived_at" IS NOT NULL AS "archived"
    FROM ${tableRef(model.tableName)}
    WHERE ${scopeForChangeRow(ctx, model, sql`${change.recordId}`)} AND (${approval})
    FOR UPDATE
  `,
  );
  if (!row) throw new HTTPException(403, { message: '当前用户无权审批此记录' });
  return row;
}

export async function decideAppBuilderChange(appId: number, changeId: number, input: DecideAppBuilderChangeInput) {
  return withAppBuilderRuntimeTransaction(
    appId,
    async (ctx) => {
      const { app, tx, actor, release } = ctx;
      const change = await loadAppBuilderChange(tx, app.id, app.tenantId, changeId);
      const source = await assertAppBuilderApprover(ctx, change);
      if (change.status !== 'pending' || change.revision !== input.expectedRevision) {
        throw new HTTPException(409, { message: '该变更已被处理或已刷新，请重新加载' });
      }

      let status: 'applied' | 'rejected' | 'conflict' = 'rejected';
      let record: AppBuilderRecord | null = null;
      if (input.decision === 'approve') {
        status = 'conflict';
        if (
          !source.archived &&
          source.revision === change.recordRevision &&
          release.version === change.releaseVersion
        ) {
          try {
            // The savepoint keeps the approval transaction usable when a live constraint rejects the proposal.
            record = await tx.transaction((savepoint) =>
              applyApprovedChangeInTransaction(
                { ...ctx, tx: savepoint },
                {
                  actor,
                  modelKey: change.model,
                  recordId: change.recordId,
                  actionKey: change.action,
                  values: change.values,
                  expectedRecordRevision: change.recordRevision,
                  releaseVersion: change.releaseVersion,
                  changeId: change.id,
                },
              ),
            );
            status = 'applied';
          } catch (error) {
            if (!(error instanceof HTTPException) || ![400, 404, 409, 422].includes(error.status)) throw error;
          }
        }
      }
      const updated = await finishAppBuilderChange(tx, change, actor.userId, status);
      return { change: await presentVisibleAppBuilderChange(ctx, updated), record };
    },
    { lockApp: true },
  );
}
