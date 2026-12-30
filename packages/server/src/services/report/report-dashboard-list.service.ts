import type { QueryOutputOf } from '@zenith/shared/core';
import { and, asc, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db } from '../../db';
import {
  reportDashboardCategories,
  reportDashboards,
  reportDashboardFavorites,
  reportFolders,
  users,
} from '../../db/schema';
import { buildListResult, emptyListResult } from '../../lib/list-query';
import { buildWhere, keywordCondition, withPagination } from '../../lib/where-helpers';
import { formatNullableDateTime, formatTimestamps } from '../../lib/datetime';
import { currentUserOrNull } from '../../lib/context';
import { reportDashboardContract, type ReportDashboard } from '@zenith/shared/report';
import { reportTenantScope } from './report-access';
import { accessibleReportResourceCondition, listAccessibleReportResourceIds } from './report-resource-acl.service';

type DashboardListRow = {
  id: number;
  ownerId: number | null;
  ownerName: string | null;
  folderId: number | null;
  folderName: string | null;
  name: string;
  widgetCount: number;
  kpiWidgetCount: number;
  categoryId: number | null;
  categoryName: string | null;
  status: ReportDashboard['status'];
  lifecycleStatus: ReportDashboard['lifecycleStatus'];
  revision: number;
  publishedAt: Date | null;
  publishedBy: number | null;
  publishedByName: string | null;
  remark: string | null;
  createdBy: number | null;
  updatedBy: number | null;
  createdAt: Date;
  updatedAt: Date;
};

/** 列表行映射：设计结构（layout/widgets/…）不在投影内，只回 widgetCount。 */
export function mapDashboardListItem(row: DashboardListRow, favorited?: boolean) {
  return {
    id: row.id,
    ownerId: row.ownerId ?? null,
    ownerName: row.ownerName ?? null,
    folderId: row.folderId ?? null,
    folderName: row.folderName ?? null,
    name: row.name,
    widgetCount: row.widgetCount,
    kpiWidgetCount: row.kpiWidgetCount,
    categoryId: row.categoryId ?? null,
    categoryName: row.categoryName ?? null,
    favorited,
    status: row.status,
    lifecycleStatus: row.lifecycleStatus,
    revision: row.revision,
    publishedAt: formatNullableDateTime(row.publishedAt),
    publishedBy: row.publishedBy ?? null,
    publishedByName: row.publishedByName ?? null,
    remark: row.remark ?? null,
    createdBy: row.createdBy ?? null,
    updatedBy: row.updatedBy ?? null,
    ...formatTimestamps(row),
  };
}

export async function listDashboards(
  query: QueryOutputOf<typeof reportDashboardContract.list>,
  options: { includeTotal?: boolean } = {},
) {
  const { page, pageSize, keyword, folderId, ownerId, status, lifecycleStatus, categoryId, favorited } = query;
  const uid = currentUserOrNull()?.userId;
  const visible = await accessibleReportResourceCondition('dashboard', reportDashboards.id);
  if (visible === null) return emptyListResult(page, pageSize);
  // 停用仪表盘对非编辑者不可见：列表同样回传草稿/发布快照，不能只依赖详情与取数接口拦截
  const editableIds = await listAccessibleReportResourceIds('dashboard', 'editor');
  const statusVisibility =
    editableIds === null
      ? undefined
      : editableIds.length === 0
        ? eq(reportDashboards.status, 'enabled')
        : or(eq(reportDashboards.status, 'enabled'), inArray(reportDashboards.id, editableIds));
  // 「我的收藏」：先取收藏的仪表盘 id 集合，为空直接返回空页
  let favoriteIds: number[] | undefined;
  if (favorited && uid) {
    const favRows = await db
      .select({ id: reportDashboardFavorites.dashboardId })
      .from(reportDashboardFavorites)
      .where(eq(reportDashboardFavorites.userId, uid));
    favoriteIds = favRows.map((row) => row.id);
    if (favoriteIds.length === 0) return emptyListResult(page, pageSize);
  }
  const where = buildWhere(
    reportTenantScope(reportDashboards),
    visible,
    statusVisibility,
    folderId ? eq(reportDashboards.folderId, folderId) : undefined,
    ownerId ? eq(reportDashboards.ownerId, ownerId) : undefined,
    keywordCondition(keyword, [reportDashboards.name, reportDashboards.remark], 'ilike'),
    status ? eq(reportDashboards.status, status) : undefined,
    lifecycleStatus ? eq(reportDashboards.lifecycleStatus, lifecycleStatus) : undefined,
    categoryId ? eq(reportDashboards.categoryId, categoryId) : undefined,
    favoriteIds ? inArray(reportDashboards.id, favoriteIds) : undefined,
  );
  return buildListResult({
    page,
    pageSize,
    count: () => (options.includeTotal === false ? Promise.resolve(0) : db.$count(reportDashboards, where)),
    rows: async () => {
      const publishedByUser = alias(users, 'dashboard_published_by');
      const owner = alias(users, 'dashboard_owner');
      const rows = await withPagination(
        db
          .select({
            id: reportDashboards.id,
            ownerId: reportDashboards.ownerId,
            ownerName: sql<string | null>`coalesce(${owner.nickname}, ${owner.username})`,
            folderId: reportDashboards.folderId,
            folderName: reportFolders.name,
            name: reportDashboards.name,
            widgetCount: sql<number>`jsonb_array_length(${reportDashboards.widgets})`,
            kpiWidgetCount: sql<number>`coalesce((select count(*)::int from jsonb_array_elements(coalesce(${reportDashboards.publishedSnapshot} -> 'widgets', '[]'::jsonb)) as w where w ->> 'type' = 'kpi'), 0)`,
            categoryId: reportDashboards.categoryId,
            categoryName: reportDashboardCategories.name,
            status: reportDashboards.status,
            lifecycleStatus: reportDashboards.lifecycleStatus,
            revision: reportDashboards.revision,
            publishedAt: reportDashboards.publishedAt,
            publishedBy: reportDashboards.publishedBy,
            publishedByName: sql<string | null>`coalesce(${publishedByUser.nickname}, ${publishedByUser.username})`,
            remark: reportDashboards.remark,
            createdBy: reportDashboards.createdBy,
            updatedBy: reportDashboards.updatedBy,
            createdAt: reportDashboards.createdAt,
            updatedAt: reportDashboards.updatedAt,
          })
          .from(reportDashboards)
          .leftJoin(reportDashboardCategories, eq(reportDashboards.categoryId, reportDashboardCategories.id))
          .leftJoin(reportFolders, eq(reportDashboards.folderId, reportFolders.id))
          .leftJoin(publishedByUser, eq(reportDashboards.publishedBy, publishedByUser.id))
          .leftJoin(owner, eq(reportDashboards.ownerId, owner.id))
          .where(where)
          .orderBy(
            ...(query.sortBy
              ? [
                  sql`${query.sortOrder === 'asc' ? asc(reportDashboards[query.sortBy]) : desc(reportDashboards[query.sortBy])} nulls last`,
                ]
              : []),
            desc(reportDashboards.id),
          )
          .$dynamic(),
        page,
        pageSize,
      );
      let favSet = new Set<number>();
      if (uid && rows.length > 0) {
        const favRows = await db
          .select({ id: reportDashboardFavorites.dashboardId })
          .from(reportDashboardFavorites)
          .where(
            and(
              eq(reportDashboardFavorites.userId, uid),
              inArray(
                reportDashboardFavorites.dashboardId,
                rows.map((row) => row.id),
              ),
            ),
          );
        favSet = new Set(favRows.map((row) => row.id));
      }
      return rows.map((row) => mapDashboardListItem(row, uid ? favSet.has(row.id) : undefined));
    },
  });
}
