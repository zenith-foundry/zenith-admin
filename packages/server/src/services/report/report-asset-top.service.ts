import dayjs from 'dayjs';
import { and, desc, eq, gte, inArray, isNotNull, or, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import type { QueryOutputOf } from '@zenith/shared/core';
import { reportAssetContract, reportDeprecationNoticeSchema } from '@zenith/shared/report';
import type { ReportAssetUsageSummary, ReportDeprecationNotice, ReportResourceType } from '@zenith/shared/report';
import { db } from '../../db';
import {
  reportAssetTemplates,
  reportAssetUsageLogs,
  reportDashboards,
  reportDatasets,
  reportDatasources,
  reportDeprecationNotices,
  reportFillTemplates,
  reportMetrics,
  reportPrintTemplates,
} from '../../db/schema';
import { formatNullableDateTime } from '../../lib/datetime';
import { pickEntity } from '../../lib/entity-map';
import { buildWhere } from '../../lib/where-helpers';
import { reportScopedWhere, reportTenantScope } from './report-access';
import { listAccessibleReportResourceIds } from './report-resource-acl.service';

type DeprecationRow = typeof reportDeprecationNotices.$inferSelect;

const REPORT_ASSET_RESOURCE_TYPES: ReportResourceType[] = [
  'datasource',
  'dataset',
  'dashboard',
  'metric',
  'print_template',
  'fill_template',
  'asset_template',
];

async function resourceAclCondition(resourceTypeColumn: AnyPgColumn, resourceIdColumn: AnyPgColumn): Promise<SQL> {
  const access = await Promise.all(
    REPORT_ASSET_RESOURCE_TYPES.map(async (resourceType) => ({
      resourceType,
      ids: await listAccessibleReportResourceIds(resourceType),
    })),
  );
  const conditions = access.flatMap(({ resourceType, ids }) => {
    if (ids?.length === 0) return [];
    return [
      ids
        ? and(eq(resourceTypeColumn, resourceType), inArray(resourceIdColumn, ids))!
        : eq(resourceTypeColumn, resourceType),
    ];
  });
  return or(...conditions) ?? sql`false`;
}

export function mapReportDeprecationNotice(row: DeprecationRow): ReportDeprecationNotice {
  return pickEntity(reportDeprecationNoticeSchema, row);
}

async function filterExistingReportResources(
  rows: ReadonlyArray<{ resourceType: ReportResourceType; resourceId: number }>,
): Promise<Set<string>> {
  const idsByType = new Map<ReportResourceType, number[]>();
  for (const row of rows) {
    const ids = idsByType.get(row.resourceType);
    if (ids) ids.push(row.resourceId);
    else idsByType.set(row.resourceType, [row.resourceId]);
  }
  const existing = new Set<string>();
  await Promise.all(
    [...idsByType].map(async ([resourceType, rawIds]) => {
      const ids = [...new Set(rawIds)];
      if (ids.length === 0) return;
      let found: number[] = [];
      switch (resourceType) {
        case 'datasource':
          found = (
            await db
              .select({ id: reportDatasources.id })
              .from(reportDatasources)
              .where(buildWhere(inArray(reportDatasources.id, ids), reportTenantScope(reportDatasources)))
          ).map((row) => row.id);
          break;
        case 'dataset':
          found = (
            await db
              .select({ id: reportDatasets.id })
              .from(reportDatasets)
              .where(buildWhere(inArray(reportDatasets.id, ids), reportTenantScope(reportDatasets)))
          ).map((row) => row.id);
          break;
        case 'dashboard':
          found = (
            await db
              .select({ id: reportDashboards.id })
              .from(reportDashboards)
              .where(buildWhere(inArray(reportDashboards.id, ids), reportTenantScope(reportDashboards)))
          ).map((row) => row.id);
          break;
        case 'metric':
          found = (
            await db
              .select({ id: reportMetrics.id })
              .from(reportMetrics)
              .where(buildWhere(inArray(reportMetrics.id, ids), reportTenantScope(reportMetrics)))
          ).map((row) => row.id);
          break;
        case 'print_template':
          found = (
            await db
              .select({ id: reportPrintTemplates.id })
              .from(reportPrintTemplates)
              .where(buildWhere(inArray(reportPrintTemplates.id, ids), reportTenantScope(reportPrintTemplates)))
          ).map((row) => row.id);
          break;
        case 'fill_template':
          found = (
            await db
              .select({ id: reportFillTemplates.id })
              .from(reportFillTemplates)
              .where(buildWhere(inArray(reportFillTemplates.id, ids), reportTenantScope(reportFillTemplates)))
          ).map((row) => row.id);
          break;
        case 'asset_template':
          found = (
            await db
              .select({ id: reportAssetTemplates.id })
              .from(reportAssetTemplates)
              .where(buildWhere(inArray(reportAssetTemplates.id, ids), reportTenantScope(reportAssetTemplates)))
          ).map((row) => row.id);
          break;
      }
      for (const id of found) existing.add(`${resourceType}:${id}`);
    }),
  );
  return existing;
}

export async function listTopReportAssets(
  query: QueryOutputOf<typeof reportAssetContract.topAssets>,
): Promise<ReportAssetUsageSummary[]> {
  const { days, limit } = query;
  const startAt = dayjs().subtract(days, 'day').toDate();
  const scope = reportTenantScope(reportAssetUsageLogs);
  const acl = await resourceAclCondition(reportAssetUsageLogs.resourceType, reportAssetUsageLogs.resourceId);
  const candidates = await db
    .select({
      resourceType: reportAssetUsageLogs.resourceType,
      resourceId: reportAssetUsageLogs.resourceId,
      count: sql<number>`count(*)::int`,
    })
    .from(reportAssetUsageLogs)
    .where(buildWhere(gte(reportAssetUsageLogs.occurredAt, startAt), acl, ...(scope ? [scope] : [])))
    .groupBy(reportAssetUsageLogs.resourceType, reportAssetUsageLogs.resourceId)
    .orderBy(desc(sql`count(*)`))
    .limit(Math.min(limit * 3, 200));
  if (candidates.length === 0) return [];

  const pairCondition = or(
    ...candidates.map((row) =>
      and(
        eq(reportAssetUsageLogs.resourceType, row.resourceType),
        eq(reportAssetUsageLogs.resourceId, row.resourceId),
      )!,
    ),
  )!;
  const noticePairCondition = or(
    ...candidates.map((row) =>
      and(
        eq(reportDeprecationNotices.resourceType, row.resourceType),
        eq(reportDeprecationNotices.resourceId, row.resourceId),
      )!,
    ),
  )!;
  const [existing, usageRows, noticeRows] = await Promise.all([
    filterExistingReportResources(candidates),
    db
      .select({
        resourceType: reportAssetUsageLogs.resourceType,
        resourceId: reportAssetUsageLogs.resourceId,
        views: sql<number>`sum(case when ${reportAssetUsageLogs.action} = 'view' then 1 else 0 end)::int`,
        queries: sql<number>`sum(case when ${reportAssetUsageLogs.action} = 'query' then 1 else 0 end)::int`,
        exports: sql<number>`sum(case when ${reportAssetUsageLogs.action} = 'export' then 1 else 0 end)::int`,
        uniqueUsers: sql<number>`count(distinct ${reportAssetUsageLogs.userId})::int`,
        lastUsedAt: sql<Date | null>`max(${reportAssetUsageLogs.occurredAt})`,
      })
      .from(reportAssetUsageLogs)
      .where(buildWhere(gte(reportAssetUsageLogs.occurredAt, startAt), scope, pairCondition))
      .groupBy(reportAssetUsageLogs.resourceType, reportAssetUsageLogs.resourceId),
    db
      .select()
      .from(reportDeprecationNotices)
      .where(
        reportScopedWhere(
          reportDeprecationNotices,
          and(noticePairCondition, isNotNull(reportDeprecationNotices.publishedAt))!,
        ),
      )
      .orderBy(desc(reportDeprecationNotices.effectiveAt)),
  ]);

  const usageByKey = new Map<string, (typeof usageRows)[number]>();
  for (const row of usageRows) usageByKey.set(`${row.resourceType}:${row.resourceId}`, row);
  const noticeByKey = new Map<string, DeprecationRow>();
  for (const row of noticeRows) {
    const key = `${row.resourceType}:${row.resourceId}`;
    if (!noticeByKey.has(key)) noticeByKey.set(key, row);
  }
  const now = new Date();
  const out: ReportAssetUsageSummary[] = [];
  for (const row of candidates) {
    const key = `${row.resourceType}:${row.resourceId}`;
    if (!existing.has(key)) continue;
    const usage = usageByKey.get(key);
    const notice = noticeByKey.get(key) ?? null;
    out.push({
      resourceType: row.resourceType,
      resourceId: row.resourceId,
      views: Number(usage?.views ?? 0),
      queries: Number(usage?.queries ?? 0),
      exports: Number(usage?.exports ?? 0),
      uniqueUsers: Number(usage?.uniqueUsers ?? 0),
      lastUsedAt: formatNullableDateTime(usage?.lastUsedAt),
      deprecated: Boolean(notice && notice.effectiveAt <= now),
      deprecationNotice: notice ? mapReportDeprecationNotice(notice) : null,
    });
    if (out.length >= limit) break;
  }
  return out;
}
