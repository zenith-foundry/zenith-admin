import { desc, eq, inArray, sql } from 'drizzle-orm';
import {
  CMS_WIDGET_HIGH_FANOUT_THRESHOLD,
  CMS_WIDGET_RENDERER_KEYS,
  cmsWidgetListItemSchema,
  cmsWidgetOptionSchema,
} from '@zenith/shared/cms';
import type { CmsWidgetRendererKey } from '@zenith/shared/cms';
import { db } from '../../db';
import { cmsWidgetRefs, cmsWidgets, type CmsWidgetRow } from '../../db/schema';
import { pickEntity } from '../../lib/entity-map';
import { buildListResult } from '../../lib/list-query';
import { buildWhere, keywordCondition, withPagination } from '../../lib/where-helpers';
import { assertSiteAccess, ensureCmsSiteExists } from './cms-sites.service';
import { resolveCmsResourcePayload } from './cms-resource-refs.service';

const rendererKeys = new Set<string>(CMS_WIDGET_RENDERER_KEYS);

export function rendererKey(value: unknown, fallback: CmsWidgetRendererKey = 'list-sidebar'): CmsWidgetRendererKey {
  return typeof value === 'string' && rendererKeys.has(value) ? (value as CmsWidgetRendererKey) : fallback;
}

export interface CmsWidgetReferenceStats {
  referenceCount: number;
  impactCount: number;
}

/** 列表投影选择集：排除 draftData / publishedData 两个 data 大列。 */
const cmsWidgetListColumns = {
  id: cmsWidgets.id,
  siteId: cmsWidgets.siteId,
  name: cmsWidgets.name,
  code: cmsWidgets.code,
  type: cmsWidgets.type,
  schemaVersion: cmsWidgets.schemaVersion,
  publishedName: cmsWidgets.publishedName,
  draftRevision: cmsWidgets.draftRevision,
  publishedRevision: cmsWidgets.publishedRevision,
  status: cmsWidgets.status,
  defaultRendererKey: cmsWidgets.defaultRendererKey,
  remark: cmsWidgets.remark,
  createdBy: cmsWidgets.createdBy,
  updatedBy: cmsWidgets.updatedBy,
  createdAt: cmsWidgets.createdAt,
  updatedAt: cmsWidgets.updatedAt,
};

type CmsWidgetListRow = {
  id: number;
  siteId: number;
  name: string;
  code: string;
  type: CmsWidgetRow['type'];
  schemaVersion: number;
  publishedName: string | null;
  draftRevision: number;
  publishedRevision: number;
  status: CmsWidgetRow['status'];
  defaultRendererKey: string;
  remark: string | null;
  createdBy: number | null;
  updatedBy: number | null;
  createdAt: Date;
  updatedAt: Date;
};

export function mapCmsWidgetListItem(
  row: CmsWidgetListRow,
  stats: CmsWidgetReferenceStats = { referenceCount: 0, impactCount: 0 },
) {
  return pickEntity(cmsWidgetListItemSchema, row, {
    defaultRendererKey: rendererKey(row.defaultRendererKey),
    referenceCount: stats.referenceCount,
    impactCount: stats.impactCount,
    highFanout: stats.impactCount >= CMS_WIDGET_HIGH_FANOUT_THRESHOLD,
    hasUnpublishedChanges: row.draftRevision !== row.publishedRevision,
  });
}

export function mapCmsWidgetOption(row: Pick<CmsWidgetListRow, 'id' | 'name' | 'code' | 'type'>) {
  return pickEntity(cmsWidgetOptionSchema, row);
}

export async function referenceStats(widgetIds: number[]): Promise<Map<number, CmsWidgetReferenceStats>> {
  if (widgetIds.length === 0) return new Map();
  const rows = await db
    .select({
      widgetId: cmsWidgetRefs.widgetId,
      referenceCount: sql<number>`count(*)::int`,
      impactCount: sql<number>`count(distinct (${cmsWidgetRefs.ownerType}::text || ':' || ${cmsWidgetRefs.ownerId}::text))::int`,
    })
    .from(cmsWidgetRefs)
    .where(inArray(cmsWidgetRefs.widgetId, widgetIds))
    .groupBy(cmsWidgetRefs.widgetId);
  return new Map(
    rows.map((row) => [
      row.widgetId,
      {
        referenceCount: row.referenceCount,
        impactCount: row.impactCount,
      },
    ]),
  );
}

export async function listCmsWidgets(params: {
  page: number;
  pageSize: number;
  siteId: number;
  keyword?: string;
  status?: CmsWidgetRow['status'];
  type?: CmsWidgetRow['type'];
}) {
  await ensureCmsSiteExists(params.siteId);
  await assertSiteAccess(params.siteId);
  const where = buildWhere(
    eq(cmsWidgets.siteId, params.siteId),
    keywordCondition(params.keyword, [cmsWidgets.name, cmsWidgets.code], 'ilike'),
    params.status ? eq(cmsWidgets.status, params.status) : undefined,
    params.type ? eq(cmsWidgets.type, params.type) : undefined,
  );
  const result = await buildListResult({
    page: params.page,
    pageSize: params.pageSize,
    count: () => db.$count(cmsWidgets, where),
    rows: async () => {
      const rows = await withPagination(
        db.select(cmsWidgetListColumns).from(cmsWidgets).where(where).orderBy(desc(cmsWidgets.id)).$dynamic(),
        params.page,
        params.pageSize,
      );
      const stats = await referenceStats(rows.map((row) => row.id));
      return rows.map((row) => mapCmsWidgetListItem(row, stats.get(row.id)));
    },
  });
  return resolveCmsResourcePayload(result, params.siteId);
}

export async function listPublishedCmsWidgets(query: { siteId: number; keyword?: string; limit: number }) {
  await ensureCmsSiteExists(query.siteId);
  await assertSiteAccess(query.siteId);
  const rows = await db
    .select({ id: cmsWidgets.id, name: cmsWidgets.name, code: cmsWidgets.code, type: cmsWidgets.type })
    .from(cmsWidgets)
    .where(
      buildWhere(
        eq(cmsWidgets.siteId, query.siteId),
        eq(cmsWidgets.status, 'published'),
        keywordCondition(query.keyword, [cmsWidgets.name, cmsWidgets.code], 'ilike'),
      ),
    )
    .orderBy(cmsWidgets.name, cmsWidgets.id)
    .limit(query.limit);
  return rows.map((row) => mapCmsWidgetOption(row));
}
