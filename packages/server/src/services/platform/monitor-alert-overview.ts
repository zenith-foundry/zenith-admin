import { eq, gte, sql } from 'drizzle-orm';
import { db, hasExplicitDbExecutor } from '../../db';
import { currentExplicitDbScope } from '../../db/scope';
import { monitorAlertEvents } from '../../db/schema';
import type { MonitorAlertOverview, MonitorAlertOverviewRange } from '@zenith/shared/platform';
import { MONITOR_ALERT_LEVELS } from '@zenith/shared/platform';
import { getTenantScopeId, tenantScope } from '../../lib/tenant';
import { currentUser } from '../../lib/context';
import { TtlCache } from '../../lib/ttl-cache';
import { buildWhere } from '../../lib/where-helpers';
import { formatNullableDateTime } from '../../lib/datetime';
import { localDate } from '../../lib/datetime-sql';

const OVERVIEW_RANGE_DAYS: Record<MonitorAlertOverviewRange, number> = { '24h': 1, '7d': 7, '30d': 30 };
const OVERVIEW_CACHE_TTL_MS = 10_000;
const overviewCache = new TtlCache<string, MonitorAlertOverview>(OVERVIEW_CACHE_TTL_MS, {
  jitter: 0.1,
  staleWhileRevalidate: false,
});

export function clearAlertOverviewCache(): void {
  overviewCache.clear();
}

function alertOverviewCacheKey(range: MonitorAlertOverviewRange): string | null {
  if (hasExplicitDbExecutor() || currentExplicitDbScope()) return null;
  const scope = getTenantScopeId(currentUser());
  return JSON.stringify([range, scope === undefined ? 'all' : scope === null ? 'none' : scope]);
}

/** 平均分钟数：PG 的 EXTRACT(EPOCH) 返回秒，除 60 后保留一位小数 */
function avgMinutes(value: unknown): number | null {
  if (value == null) return null;
  const num = Number(value);
  return Number.isFinite(num) ? Math.round((num / 60) * 10) / 10 : null;
}

type AlertOverviewRangeAggregate = {
  fired: number;
  resolved: number;
  notify_failed: number;
  mtta: number | null;
  mttr: number | null;
  trend: Array<{ date: string; fired: number; resolved: number }>;
  topRules: Array<{ ruleId: number; ruleName: string; count: number }>;
};

async function loadAlertOverview(range: MonitorAlertOverviewRange): Promise<MonitorAlertOverview> {
  const scope = tenantScope(monitorAlertEvents);
  const since = new Date(Date.now() - OVERVIEW_RANGE_DAYS[range] * 24 * 60 * 60_000);
  const firingWhere = buildWhere(scope, eq(monitorAlertEvents.status, 'firing'))!;
  // 触发时间落在窗口内的事件；恢复数按同一批事件的恢复情况统计，
  // 避免「窗口内恢复但触发于窗口外」的事件让两条趋势线来自不同样本。
  // 必须用 gte() 而非 sql`${col} >= ${date}`：后者把裸 JS Date 插进模板时没有列的类型编码器，
  // 驱动序列化参数时直接抛 ERR_INVALID_ARG_TYPE
  const rangeWhere = buildWhere(scope, gte(monitorAlertEvents.triggeredAt, since))!;

  const [levelRows, rangeRows] = await Promise.all([
    db
      .select({
        level: monitorAlertEvents.level,
        count: sql<number>`count(*)::int`,
        pendingCount: sql<number>`count(*) filter (where ${monitorAlertEvents.handleStatus} = 'pending')::int`,
        oldestPending: sql<Date | null>`min(${monitorAlertEvents.triggeredAt}) filter (where ${monitorAlertEvents.handleStatus} = 'pending')`,
      })
      .from(monitorAlertEvents)
      .where(firingWhere)
      .groupBy(monitorAlertEvents.level),
    db.execute<AlertOverviewRangeAggregate>(sql`
      with range_events as materialized (
        select ${monitorAlertEvents.triggeredAt} as triggered_at,
          ${monitorAlertEvents.acknowledgedAt} as acknowledged_at,
          ${monitorAlertEvents.resolvedAt} as resolved_at,
          ${monitorAlertEvents.status} as status,
          ${monitorAlertEvents.notifyStatus} as notify_status,
          ${monitorAlertEvents.ruleId} as rule_id,
          ${monitorAlertEvents.ruleName} as rule_name
        from ${monitorAlertEvents}
        where ${rangeWhere}
      ), summary as (
        select count(*)::int as fired,
          count(*) filter (where status = 'resolved')::int as resolved,
          count(*) filter (where notify_status in ('partial','failed'))::int as notify_failed,
          avg(extract(epoch from (acknowledged_at - triggered_at))) as mtta,
          avg(extract(epoch from (resolved_at - triggered_at))) as mttr
        from range_events
      ), trend as (
        select coalesce(json_agg(json_build_object('date', date, 'fired', fired, 'resolved', resolved) order by date), '[]'::json) as data
        from (
          select ${localDate(sql`range_events.triggered_at`)} as date,
            count(*)::int as fired,
            count(*) filter (where status = 'resolved')::int as resolved
          from range_events
          group by 1 order by 1
        ) t
      ), top_rules as (
        select coalesce(json_agg(json_build_object('ruleId', rule_id, 'ruleName', rule_name, 'count', count) order by count desc), '[]'::json) as data
        from (
          select rule_id, rule_name, count(*)::int as count
          from range_events
          group by 1, 2
          order by count desc
          limit 5
        ) t
      )
      select s.fired, s.resolved, s.notify_failed, s.mtta, s.mttr, tr.data as trend, top.data as "topRules"
      from summary s, trend tr, top_rules top
    `),
  ]);

  const levelMap = new Map(levelRows.map((row) => [row.level, row.count]));
  const pendingTotal = levelRows.reduce((sum, row) => sum + Number(row.pendingCount ?? 0), 0);
  const oldestPendingAt = levelRows.reduce<Date | null>((oldest, row) => {
    if (!row.oldestPending) return oldest;
    const candidate = new Date(row.oldestPending);
    return !oldest || candidate < oldest ? candidate : oldest;
  }, null);
  const rangeStat = rangeRows[0];

  return {
    range,
    firingTotal: levelRows.reduce((sum, row) => sum + row.count, 0),
    // 补齐没有告警的级别：缺项会让前端的三张统计卡时有时无
    firingByLevel: MONITOR_ALERT_LEVELS.map((level) => ({ level, count: levelMap.get(level) ?? 0 })),
    pendingTotal,
    oldestPendingAt: formatNullableDateTime(oldestPendingAt),
    oldestPendingMinutes: oldestPendingAt
      ? Math.max(0, Math.round((Date.now() - oldestPendingAt.getTime()) / 60_000))
      : null,
    firedInRange: rangeStat?.fired ?? 0,
    resolvedInRange: rangeStat?.resolved ?? 0,
    notifyFailedInRange: rangeStat?.notify_failed ?? 0,
    mttaMinutes: avgMinutes(rangeStat?.mtta),
    mttrMinutes: avgMinutes(rangeStat?.mttr),
    trend: rangeStat?.trend ?? [],
    topRules: rangeStat?.topRules ?? [],
  };
}

export async function getAlertOverview(range: MonitorAlertOverviewRange): Promise<MonitorAlertOverview> {
  const key = alertOverviewCacheKey(range);
  if (!key) return loadAlertOverview(range);
  return overviewCache.get(key, () => loadAlertOverview(range));
}
