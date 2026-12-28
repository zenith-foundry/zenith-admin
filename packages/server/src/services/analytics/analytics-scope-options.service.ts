import { db } from '../../db';
import { analyticsSites, userEvents } from '../../db/schema';
import { currentUser } from '../../lib/context';
import { getTenantScopeId, tenantScope } from '../../lib/tenant';
import { TtlCache } from '../../lib/ttl-cache';
import { runAnalyticsQuery } from './analytics-query-budget';
import { analyticsEventScope } from './analytics-scope';

const observedApps = new TtlCache<ReturnType<typeof getTenantScopeId>, string[]>(30_000, {
  staleWhileRevalidate: false,
});

/** 站点随配置实时读取，事件中出现过的应用按可见范围合并并缓存查询。 */
export async function getScopeOptions() {
  const scope = getTenantScopeId(currentUser());
  const [sites, appIds] = await Promise.all([
    db
      .select({ id: analyticsSites.id, name: analyticsSites.name, appId: analyticsSites.appId })
      .from(analyticsSites)
      .where(tenantScope(analyticsSites))
      .orderBy(analyticsSites.name)
      .limit(200),
    observedApps.get(scope, () =>
      runAnalyticsQuery(async () => {
        const rows = await db
          .select({ appId: userEvents.appId })
          .from(userEvents)
          .where(analyticsEventScope())
          .groupBy(userEvents.appId)
          .orderBy(userEvents.appId)
          .limit(100);
        return rows.map((row) => row.appId);
      }),
    ),
  ]);

  return { sites, appIds: [...new Set([...sites.map((site) => site.appId), ...appIds])].sort() };
}
