import { desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { db } from '../../db';
import { cmsChannels, cmsContents, cmsContentWorkingCopies, cmsSites } from '../../db/schema';
import { buildWhere, keywordCondition } from '../../lib/where-helpers';
import { getAccessibleChannelIds } from './cms-channels.service';
import { cmsContentDataScope } from './cms-content-access.service';

/** 顶部统一搜索使用：一次查询覆盖全部可访问站点，不执行 count 与栏目级逐站校验。 */
export async function searchCmsContentsForPalette(siteIds: readonly number[], keyword: string, limit: number) {
  if (siteIds.length === 0) return [];
  const accessibleChannelIds = await getAccessibleChannelIds();
  const scopeCondition = await cmsContentDataScope();
  const workingChannel = sql<number>`(${cmsContentWorkingCopies.snapshot}->>'channelId')::integer`;
  const workingCondition = buildWhere(
    eq(cmsContentWorkingCopies.contentId, cmsContents.id),
    accessibleChannelIds !== null ? inArray(workingChannel, accessibleChannelIds) : undefined,
    keywordCondition(
      keyword,
      [sql`${cmsContentWorkingCopies.snapshot}->>'title'`, sql`${cmsContentWorkingCopies.snapshot}->>'author'`],
      'ilike',
    ),
  );
  return db
    .select({
      id: cmsContents.id,
      siteId: cmsContents.siteId,
      title: cmsContents.title,
      author: cmsContents.author,
      status: cmsContents.status,
      contentType: cmsContents.contentType,
      channelName: cmsChannels.name,
      siteName: cmsSites.name,
    })
    .from(cmsContents)
    .innerJoin(cmsChannels, eq(cmsContents.channelId, cmsChannels.id))
    .innerJoin(cmsSites, eq(cmsContents.siteId, cmsSites.id))
    .where(
      buildWhere(
        inArray(cmsContents.siteId, [...siteIds]),
        accessibleChannelIds !== null ? inArray(cmsContents.channelId, accessibleChannelIds) : undefined,
        isNull(cmsContents.deletedAt),
        isNull(cmsContents.archivedAt),
        sql`exists (select 1 from ${cmsContentWorkingCopies} where ${workingCondition})`,
        scopeCondition,
      ),
    )
    .orderBy(desc(cmsContents.isTop), desc(cmsContents.topWeight), desc(cmsContents.id))
    .limit(limit);
}
