/**
 * 详情页关联记录列表查询：以已发布定义中的详情页 + 关联列表配置为唯一解析 / 授权依据。
 * 服务端强制校验父记录真实可见、租户 / 应用一致、子模型读取与字段权限，并把关联字段等值
 * 条件下推到 SQL；浏览器只能传记录 ID 与视图允许的筛选 / 排序参数。
 */
import { HTTPException } from 'hono/http-exception';
import { sql } from 'drizzle-orm';
import type { QueryOutputOf } from '@zenith/shared/core';
import type { AppBuilderRecord, appBuilderContract } from '@zenith/shared/app-builder';
import { getRuntimeModel, withAppBuilderRuntimeTransaction } from './app-builder.service';
import { parseRecordFilters, resolveRecordSort } from './app-builder-authorization';
import { roleAllowedForAppBuilder } from './app-builder-runtime-view';
import {
  assertOperationGranted,
  loadRawRecordRow,
  mapRecordRowsWithMasking,
  resolveReadableUnion,
  validateRelationFilterTargets,
} from './app-builder-runtime-helpers';
import {
  buildOrderBySql,
  buildRecordWhereSql,
  executeRows,
  maskedRecordSelectFieldsSql,
  operationScopePredicateSql,
  tableRef,
  type AppBuilderRawRecordRow,
} from './app-builder-runtime-sql';
import { pageOffset } from '../../lib/pagination';

export async function listAppBuilderRelatedRecords(
  appId: number,
  pageKey: string,
  relatedListKey: string,
  parentRecordId: number,
  q: QueryOutputOf<typeof appBuilderContract.listRelatedRecords>,
): Promise<{ list: AppBuilderRecord[]; total: number; page: number; pageSize: number }> {
  return withAppBuilderRuntimeTransaction(appId, async (ctx) => {
    const definition = ctx.release.definition;
    const page = definition.pages.find((item) => item.key === pageKey);
    if (!page) throw new HTTPException(404, { message: `页面「${pageKey}」不存在或未发布` });
    if (!roleAllowedForAppBuilder(page.roles, ctx.actor.roles)) {
      throw new HTTPException(403, { message: `当前角色无权访问页面「${page.label}」` });
    }
    if (page.component !== 'detail') {
      throw new HTTPException(400, { message: `页面「${page.label}」不是标准详情页` });
    }
    const related = (page.relatedLists ?? []).find((item) => item.key === relatedListKey);
    if (!related) {
      throw new HTTPException(404, { message: `详情页「${page.label}」未配置关联列表「${relatedListKey}」` });
    }
    if (!roleAllowedForAppBuilder(related.roles, ctx.actor.roles)) {
      throw new HTTPException(403, { message: `当前角色无权访问关联列表「${related.label}」` });
    }
    const pageModelKey = page.model ?? '';
    const parentModel = getRuntimeModel(ctx.modelsByKey, pageModelKey);
    const childModel = getRuntimeModel(ctx.modelsByKey, related.model);
    const relationField = childModel.fields.find((field) => field.key === related.relationField);
    if (!relationField || relationField.type !== 'relation' || relationField.targetModel !== pageModelKey) {
      throw new HTTPException(400, { message: `关联字段「${related.relationField}」未指向父模型「${pageModelKey}」` });
    }
    const view = childModel.views.find((item) => item.key === related.viewKey);
    if (!view) throw new HTTPException(400, { message: `关联列表视图「${related.viewKey}」不存在` });

    // 父记录真实可见：应用 / 租户 fence + 读操作范围 + 未归档，缺失与越权统一 404。
    assertOperationGranted(parentModel, ctx.actor, 'read');
    const parentPredicate = operationScopePredicateSql(parentModel, ctx.actor, 'read', ctx.departmentId);
    await loadRawRecordRow(ctx.tx, ctx, parentModel, parentRecordId, {
      predicate: parentPredicate,
      notFoundMessage: '父记录不存在或当前账号无权访问',
    });

    assertOperationGranted(childModel, ctx.actor, 'read');
    const readableFields = resolveReadableUnion(childModel, ctx.actor, ctx.modelsByKey);
    if (!readableFields.has(relationField.key)) {
      throw new HTTPException(403, { message: '当前角色无权读取关联字段' });
    }
    const filters = parseRecordFilters(q.filters, childModel, readableFields);
    for (const filter of filters) {
      if (!view.filters.includes(filter.field.key)) {
        throw new HTTPException(400, {
          message: `关联列表视图未启用字段「${filter.field.label}」的筛选`,
        });
      }
    }
    await validateRelationFilterTargets(ctx.tx, ctx, filters);
    if (q.sortField && !view.columns.includes(q.sortField)) {
      throw new HTTPException(400, { message: '排序字段不在关联列表视图列中' });
    }
    const fallbackSortField =
      view.sort && readableFields.has(view.sort.field) && view.columns.includes(view.sort.field)
        ? view.sort.field
        : undefined;
    const sort = resolveRecordSort(
      {
        sortField: q.sortField ?? fallbackSortField,
        sortDirection:
          q.sortDirection ?? (q.sortField ? undefined : fallbackSortField ? view.sort?.direction : undefined),
      },
      childModel,
      readableFields,
    );
    const where = buildRecordWhereSql({
      app: ctx.app,
      model: childModel,
      modelsByKey: ctx.modelsByKey,
      actor: ctx.actor,
      departmentId: ctx.departmentId,
      filters: [...filters, { field: relationField, operator: 'eq', value: parentRecordId }],
      search: q.search,
    });
    const orderBy = buildOrderBySql(sort, childModel, ctx.modelsByKey, ctx.actor, ctx.departmentId);
    const selectFields = maskedRecordSelectFieldsSql(childModel, ctx.actor, ctx.departmentId, {
      modelsByKey: ctx.modelsByKey,
      includeRelationPredicate: true,
    });
    const countQuery = sql`SELECT count(*)::int AS total FROM ${tableRef(childModel.tableName)} WHERE ${where}`;
    const rowsQuery = sql`SELECT ${selectFields} FROM ${tableRef(childModel.tableName)} WHERE ${where} ORDER BY ${orderBy} LIMIT ${q.pageSize} OFFSET ${pageOffset(q.page, q.pageSize)}`;
    const [[countRow], rows] = await Promise.all([
      executeRows<{ total: number }>(ctx.tx, countQuery),
      executeRows<AppBuilderRawRecordRow>(ctx.tx, rowsQuery),
    ]);
    const list = await mapRecordRowsWithMasking(ctx.tx, ctx, childModel, rows);
    return {
      list,
      total: Number(countRow?.total ?? 0),
      page: q.page,
      pageSize: q.pageSize,
    };
  });
}
