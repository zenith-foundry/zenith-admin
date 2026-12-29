import { and, desc, eq } from 'drizzle-orm';
import { db } from '../../db';
import { miniprogramStatsSnapshots } from '../../db/schema';
import type {
  MiniprogramStatsPageItem,
  MiniprogramStatsRetentionSeries,
  MiniprogramStatsSnapshotRow,
  MiniprogramStatsSummary,
} from '../../db/schema';
import { pickEntity } from '../../lib/entity-map';
import { tenantScope } from '../../lib/tenant';
import { getDailyRetention, getDailySummaryTrend, getVisitPage } from '../../lib/wechat';
import { mapWechatError } from '../../lib/wechat-error';
import {
  miniprogramStatsSnapshotSchema,
  normalizeMiniprogramStatsDate,
  type SyncMiniprogramStatsInput,
} from '@zenith/shared/miniprogram';
import { ensureMiniprogramAccountExists, requireEnabledMiniprogramAccount } from './miniprogram-account.service';

export function mapMiniprogramStatsSnapshot(row: MiniprogramStatsSnapshotRow) {
  return pickEntity(miniprogramStatsSnapshotSchema, row, {
    startDate: normalizeMiniprogramStatsDate(row.startDate),
    endDate: normalizeMiniprogramStatsDate(row.endDate),
    summary: row.summary.map((item) => ({ ...item, refDate: normalizeMiniprogramStatsDate(item.refDate) })),
    retention: row.retention ?? { newUser: [], activeUser: [] },
    pages: row.pages ?? [],
  });
}

function toNumber(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function normalizeSummary(list: Array<Record<string, unknown>>): MiniprogramStatsSummary[] {
  return list.map((item) => ({
    refDate: String(item.ref_date ?? item.refDate ?? ''),
    visitTotal: Math.trunc(toNumber(item.visit_total ?? item.page_view)),
    shareUser: Math.trunc(toNumber(item.share_user)),
    imageUser: Math.trunc(toNumber(item.image_user)),
    articleUser: Math.trunc(toNumber(item.article_user)),
  }));
}

function normalizeSeries(value: unknown): Array<{ key: string; value: number }> {
  if (Array.isArray(value)) {
    return value.map((item) => {
      const record = (item ?? {}) as Record<string, unknown>;
      return { key: String(record.key ?? ''), value: toNumber(record.value) };
    });
  }
  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).map(([key, raw]) => ({
      key,
      value: toNumber(raw),
    }));
  }
  return [];
}

function normalizeRetention(raw: Record<string, unknown>): MiniprogramStatsRetentionSeries {
  return {
    newUser: normalizeSeries(raw.visit_uv_new),
    activeUser: normalizeSeries(raw.visit_uv),
  };
}

function normalizePages(list: Array<Record<string, unknown>>): MiniprogramStatsPageItem[] {
  return list.map((item) => ({
    pagePath: String(item.page_path ?? ''),
    pv: Math.trunc(toNumber(item.page_visit_pv)),
    uv: Math.trunc(toNumber(item.page_visit_uv)),
    stayTime: toNumber(item.page_staytime_pv),
    sharePv: Math.trunc(toNumber(item.page_share_pv)),
    shareUv: Math.trunc(toNumber(item.page_share_uv)),
  }));
}

export async function getLatestMiniprogramStats(accountId: number) {
  await ensureMiniprogramAccountExists(accountId);
  const [row] = await db
    .select()
    .from(miniprogramStatsSnapshots)
    .where(and(eq(miniprogramStatsSnapshots.accountId, accountId), tenantScope(miniprogramStatsSnapshots)))
    .orderBy(desc(miniprogramStatsSnapshots.id))
    .limit(1);
  return { snapshot: row ? mapMiniprogramStatsSnapshot(row) : null };
}

/** 同步官方 datacube：访问趋势 / 留存 / 页面访问，落库快照 */
export async function syncMiniprogramStats(input: SyncMiniprogramStatsInput) {
  const account = await requireEnabledMiniprogramAccount(input.accountId);
  const credential = {
    id: account.id,
    appId: account.appId,
    appSecret: account.appSecret,
    scope: 'miniprogram' as const,
  };
  let summaryRaw: Array<Record<string, unknown>>;
  let retentionRaw: Record<string, unknown>;
  let pagesRaw: Array<Record<string, unknown>>;
  const startDate = input.startDate.replaceAll('-', '');
  const endDate = input.endDate.replaceAll('-', '');
  try {
    [summaryRaw, retentionRaw, pagesRaw] = await Promise.all([
      getDailySummaryTrend(credential, startDate, endDate),
      getDailyRetention(credential, startDate, endDate),
      getVisitPage(credential, startDate, endDate),
    ]);
  } catch (err) {
    return mapWechatError(err);
  }
  const [row] = await db
    .insert(miniprogramStatsSnapshots)
    .values({
      accountId: input.accountId,
      startDate,
      endDate,
      summary: normalizeSummary(summaryRaw),
      retention: normalizeRetention(retentionRaw),
      pages: normalizePages(pagesRaw),
      tenantId: account.tenantId,
    })
    .returning();
  return mapMiniprogramStatsSnapshot(row);
}
