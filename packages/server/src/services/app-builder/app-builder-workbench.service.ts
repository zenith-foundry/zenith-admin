/**
 * 应用工作台数据服务：只从当前生效发布定义解析组件，按当前 actor 的模型操作、
 * 行范围、字段与关联可读权限计算聚合与待办，不接受客户端 SQL / 任意字段。
 */
import { and, desc, eq, inArray, isNull, ne, sql, type SQL } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import {
  APP_BUILDER_LIMITS,
  APP_BUILDER_WORKFLOW_BUSINESS_TYPE,
  type AppBuilderWorkbenchChartData,
  type AppBuilderWorkbenchChartItem,
  type AppBuilderWorkbenchData,
  type AppBuilderWorkbenchMetricData,
  type AppBuilderWorkbenchTodoItem,
  type AppBuilderWorkbenchTodosData,
  type AppBuilderWorkbenchWidget,
  type AppBuilderWorkbenchWidgetData,
  type AppBuilderWorkbenchWidgetWidth,
} from '@zenith/shared/app-builder';
import { appBuilderChanges, workflowInstances, workflowTasks } from '../../db/schema';
import type { AppBuilderCompiledField, AppBuilderCompiledModel } from '../../db/schema/app-builder';
import type { AppBuilderTransactionContext } from './app-builder.service';
import { withAppBuilderRuntimeTransaction } from './app-builder.service';
import { buildAppBuilderRuntimeConfig } from './app-builder-runtime-view';
import { presentAppBuilderChange } from './app-builder-change-store';
import {
  baseMetadataScopeSql,
  columnRef,
  effectiveReadFieldPredicateSql,
  executeRows,
  operationScopePredicateSql,
  tableRef,
} from './app-builder-runtime-sql';
import { exactTenantCondition } from '../../lib/tenant';
import { hasPermission } from '../../lib/context';
import { formatDateTime } from '../../lib/datetime';

function widgetWidth(widget: AppBuilderWorkbenchWidget): AppBuilderWorkbenchWidgetWidth {
  return widget.width ?? (widget.kind === 'todos' ? 'full' : 'half');
}

function basePublishedScopeSql(ctx: AppBuilderTransactionContext, model: AppBuilderCompiledModel): SQL {
  return sql`${baseMetadataScopeSql(ctx.app)} AND "archived_at" IS NULL AND (${operationScopePredicateSql(
    model,
    ctx.actor,
    'read',
    ctx.departmentId,
  )})`;
}

function readableFieldSql(ctx: AppBuilderTransactionContext, model: AppBuilderCompiledModel, fieldKey: string): SQL {
  return effectiveReadFieldPredicateSql({
    model,
    modelsByKey: ctx.modelsByKey,
    actor: ctx.actor,
    departmentId: ctx.departmentId,
    fieldKey,
  });
}

function numericAggregateSql(aggregation: string, field: AppBuilderCompiledField): SQL {
  const value = sql`${columnRef(field.column)}::numeric`;
  switch (aggregation) {
    case 'sum':
      return sql`SUM(${value})`;
    case 'avg':
      return sql`AVG(${value})`;
    case 'min':
      return sql`MIN(${value})`;
    case 'max':
      return sql`MAX(${value})`;
    default:
      return sql`SUM(${value})`;
  }
}

function parseAggregateNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

function displayGroupValue(raw: unknown): string {
  if (raw === null || raw === undefined) return '未填写';
  if (raw === true || raw === 'true') return '是';
  if (raw === false || raw === 'false') return '否';
  return String(raw);
}

async function computeMetric(
  ctx: AppBuilderTransactionContext,
  widget: Extract<AppBuilderWorkbenchWidget, { kind: 'metric' }>,
): Promise<AppBuilderWorkbenchMetricData> {
  const model = ctx.modelsByKey.get(widget.model);
  if (!model) throw new HTTPException(404, { message: `模型「${widget.model}」不存在` });
  const whereParts: SQL[] = [basePublishedScopeSql(ctx, model)];
  let field: AppBuilderCompiledField | undefined;
  let valueSql: SQL = sql`count(*)::int`;
  if (widget.aggregation !== 'count') {
    field = model.fields.find((item) => item.key === widget.field);
    if (!field || (field.type !== 'integer' && field.type !== 'decimal')) {
      throw new HTTPException(400, { message: '工作台数值指标字段不可用' });
    }
    whereParts.push(readableFieldSql(ctx, model, field.key));
    valueSql = numericAggregateSql(widget.aggregation, field);
  }
  const rows = await executeRows<{ value: unknown }>(
    ctx.tx,
    sql`SELECT ${valueSql} AS value FROM ${tableRef(model.tableName)} WHERE ${sql.join(whereParts, sql` AND `)}`,
  );
  return {
    kind: 'metric',
    key: widget.key,
    title: widget.title,
    width: widgetWidth(widget),
    aggregation: widget.aggregation,
    fieldLabel: widget.aggregation === 'count' ? null : (field?.label ?? widget.field ?? null),
    value: widget.aggregation === 'count' ? Number(rows[0]?.value ?? 0) : parseAggregateNumber(rows[0]?.value),
  };
}

async function computeChart(
  ctx: AppBuilderTransactionContext,
  widget: Extract<AppBuilderWorkbenchWidget, { kind: 'chart' }>,
): Promise<AppBuilderWorkbenchChartData> {
  const model = ctx.modelsByKey.get(widget.model);
  if (!model) throw new HTTPException(404, { message: `模型「${widget.model}」不存在` });
  const groupField = model.fields.find((item) => item.key === widget.groupBy);
  if (!groupField || groupField.type === 'relation') {
    throw new HTTPException(400, { message: '工作台图表分组字段不可用' });
  }
  let metricField: AppBuilderCompiledField | undefined;
  let valueSql: SQL = sql`count(*)::int`;
  const whereParts: SQL[] = [basePublishedScopeSql(ctx, model), readableFieldSql(ctx, model, groupField.key)];
  if (widget.aggregation !== 'count') {
    metricField = model.fields.find((item) => item.key === widget.field);
    if (!metricField || (metricField.type !== 'integer' && metricField.type !== 'decimal')) {
      throw new HTTPException(400, { message: '工作台图表指标字段不可用' });
    }
    whereParts.push(readableFieldSql(ctx, model, metricField.key));
    valueSql = numericAggregateSql(widget.aggregation, metricField);
  }
  const groupColumn = columnRef(groupField.column);
  const groupText = sql`CASE WHEN ${groupColumn} IS NULL THEN NULL ELSE ${groupColumn}::text END`;
  const rows = await executeRows<{ key: string | null; rawValue: unknown }>(
    ctx.tx,
    sql`SELECT ${groupText} AS "key", ${valueSql} AS "rawValue"
      FROM ${tableRef(model.tableName)}
      WHERE ${sql.join(whereParts, sql` AND `)}
      GROUP BY ${groupColumn}
      ORDER BY "rawValue" DESC NULLS LAST, "key" ASC NULLS LAST
      LIMIT ${APP_BUILDER_LIMITS.workbenchChartGroups}`,
  );
  const items: AppBuilderWorkbenchChartItem[] = rows.map((row) => ({
    label: displayGroupValue(row.key),
    value: parseAggregateNumber(row.rawValue) ?? 0,
  }));
  return {
    kind: 'chart',
    key: widget.key,
    title: widget.title,
    width: widgetWidth(widget),
    chartType: widget.chartType,
    aggregation: widget.aggregation,
    groupByLabel: groupField.label,
    fieldLabel: widget.aggregation === 'count' ? null : (metricField?.label ?? widget.field ?? null),
    items,
  };
}

async function loadLedgerTodos(ctx: AppBuilderTransactionContext): Promise<AppBuilderWorkbenchTodoItem[]> {
  const { app, actor, tx, release, manifest } = ctx;
  const modelClauses = manifest.models.map((model) => {
    const readPredicate = operationScopePredicateSql(model, actor, 'read', ctx.departmentId);
    const approvePredicate = operationScopePredicateSql(model, actor, 'approve', ctx.departmentId);
    return sql`(${appBuilderChanges.model} = ${model.key} AND EXISTS (
      SELECT 1 FROM ${tableRef(model.tableName)}
      WHERE "id" = ${appBuilderChanges.recordId}
        AND ${baseMetadataScopeSql(app)}
        AND "archived_at" IS NULL
        AND (${readPredicate})
        AND (${approvePredicate})
    ))`;
  });
  if (modelClauses.length === 0) return [];
  const visibility = sql`(${sql.join(modelClauses, sql` OR `)})`;
  const rows = await tx
    .select()
    .from(appBuilderChanges)
    .where(
      and(
        eq(appBuilderChanges.appId, app.id),
        exactTenantCondition(appBuilderChanges.tenantId, app.tenantId),
        eq(appBuilderChanges.status, 'pending'),
        isNull(appBuilderChanges.workflowInstanceId),
        isNull(appBuilderChanges.workflowDefinitionId),
        eq(appBuilderChanges.releaseVersion, release.version),
        ne(appBuilderChanges.requestedBy, actor.userId),
        visibility,
      ),
    )
    .orderBy(desc(appBuilderChanges.id))
    .limit(APP_BUILDER_LIMITS.workbenchTodos);
  return rows.map((row) => {
    const presented = presentAppBuilderChange(row);
    const model = ctx.modelsByKey.get(row.model);
    return {
      kind: 'ledger' as const,
      id: `ledger:${row.id}`,
      title: `${model?.label ?? row.model} #${row.recordId} · ${presented.actionLabel ?? row.action}`,
      subtitle: '台账审批',
      changeId: row.id,
      model: row.model,
      modelLabel: model?.label,
      recordId: row.recordId,
      action: row.action,
      actionLabel: presented.actionLabel,
      revision: row.revision,
      workflowInstanceId: row.workflowInstanceId,
      workflowTaskId: null,
      createdAt: presented.createdAt,
    };
  });
}

async function loadWorkflowTodos(ctx: AppBuilderTransactionContext): Promise<AppBuilderWorkbenchTodoItem[]> {
  const { app, actor, tx, release } = ctx;
  const rows = await tx
    .select({
      taskId: workflowTasks.id,
      nodeName: workflowTasks.nodeName,
      instanceId: workflowInstances.id,
      instanceTitle: workflowInstances.title,
      changeId: appBuilderChanges.id,
      model: appBuilderChanges.model,
      recordId: appBuilderChanges.recordId,
      action: appBuilderChanges.action,
      plan: appBuilderChanges.plan,
      revision: appBuilderChanges.revision,
      changeCreatedAt: appBuilderChanges.createdAt,
    })
    .from(workflowTasks)
    .innerJoin(workflowInstances, eq(workflowTasks.instanceId, workflowInstances.id))
    .innerJoin(
      appBuilderChanges,
      and(
        eq(workflowInstances.bizType, APP_BUILDER_WORKFLOW_BUSINESS_TYPE),
        sql`${workflowInstances.bizId} = ${appBuilderChanges.id}::text`,
        eq(appBuilderChanges.appId, app.id),
        exactTenantCondition(appBuilderChanges.tenantId, app.tenantId),
      ),
    )
    .where(
      and(
        exactTenantCondition(workflowInstances.tenantId, app.tenantId),
        exactTenantCondition(workflowTasks.tenantId, app.tenantId),
        eq(workflowInstances.status, 'running'),
        eq(workflowTasks.assigneeId, actor.userId),
        eq(workflowTasks.status, 'pending'),
        inArray(workflowTasks.taskKind, ['approval', 'suggestion']),
        eq(appBuilderChanges.status, 'pending'),
        eq(appBuilderChanges.releaseVersion, release.version),
      ),
    )
    .orderBy(desc(workflowTasks.createdAt), desc(workflowTasks.id))
    .limit(APP_BUILDER_LIMITS.workbenchTodos);
  return rows.map((row) => {
    const model = ctx.modelsByKey.get(row.model);
    const planLabel = row.plan?.action?.label;
    const actionLabel = planLabel ?? row.action;
    const createdAt = formatDateTime(row.changeCreatedAt);
    return {
      kind: 'workflow' as const,
      id: `workflow:${row.taskId}`,
      title: row.instanceTitle,
      subtitle: row.nodeName,
      changeId: row.changeId,
      model: row.model,
      modelLabel: model?.label,
      recordId: row.recordId,
      action: row.action,
      actionLabel,
      revision: row.revision,
      workflowInstanceId: row.instanceId,
      workflowTaskId: row.taskId,
      createdAt,
    };
  });
}

async function computeTodos(
  ctx: AppBuilderTransactionContext,
  widget: Extract<AppBuilderWorkbenchWidget, { kind: 'todos' }>,
  canHandleWorkflow: boolean,
): Promise<AppBuilderWorkbenchTodosData> {
  const source = widget.source ?? 'all';
  const items: AppBuilderWorkbenchTodoItem[] = [];
  if (source !== 'workflow') items.push(...(await loadLedgerTodos(ctx)));
  if (source !== 'ledger' && canHandleWorkflow) items.push(...(await loadWorkflowTodos(ctx)));
  items.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  return {
    kind: 'todos',
    key: widget.key,
    title: widget.title,
    width: widgetWidth(widget),
    items: items.slice(0, APP_BUILDER_LIMITS.workbenchTodos),
  };
}

async function computeWidgetData(
  ctx: AppBuilderTransactionContext,
  widget: AppBuilderWorkbenchWidget,
  canHandleWorkflow: boolean,
): Promise<AppBuilderWorkbenchWidgetData> {
  if (widget.kind === 'metric') return computeMetric(ctx, widget);
  if (widget.kind === 'chart') return computeChart(ctx, widget);
  return computeTodos(ctx, widget, canHandleWorkflow);
}

export async function getAppBuilderWorkbenchData(appId: number, pageKey?: string): Promise<AppBuilderWorkbenchData> {
  let canHandleWorkflow = false;
  try {
    canHandleWorkflow = await hasPermission('workflow:task:handle');
  } catch {
    canHandleWorkflow = false;
  }
  return withAppBuilderRuntimeTransaction(appId, async (ctx) => {
    const runtime = buildAppBuilderRuntimeConfig({
      appId: ctx.app.id,
      appName: ctx.app.name,
      version: ctx.release.version,
      definition: ctx.release.definition,
      manifest: ctx.manifest,
      actor: ctx.actor,
    });
    let page = pageKey ? runtime.pages.find((item) => item.key === pageKey) : undefined;
    if (!pageKey) {
      const home = runtime.pages.find((item) => item.key === runtime.homePageKey);
      page = home?.component === 'workbench' ? home : runtime.pages.find((item) => item.component === 'workbench');
    }
    if (!page || page.component !== 'workbench') {
      throw new HTTPException(404, { message: '工作台页面不存在或当前角色无权访问' });
    }
    const widgets: AppBuilderWorkbenchWidgetData[] = [];
    for (const widget of page.workbench?.widgets ?? []) {
      widgets.push(await computeWidgetData(ctx, widget, canHandleWorkflow));
    }
    return {
      appId: ctx.app.id,
      version: ctx.release.version,
      pageKey: page.key,
      widgets,
    };
  });
}
