import { eq } from 'drizzle-orm';
import { hasPermission } from '../../../../lib/context';
import { db } from '../../../../db';
import { cmsSites } from '../../../../db/schema';
import { getAccessibleSiteIds } from '../../../cms/cms-sites.service';
import { searchCmsContentsForPalette } from '../../../cms/cms-contents-search.service';
import type { GlobalSearchAdapter } from '../types';
import { result } from '../helpers';

export const cmsContentSearchAdapter: GlobalSearchAdapter = {
  type: 'cms-content',
  permissions: ['cms:content:list'],
  async search({ q, limit }) {
    if (!(await hasPermission('cms:content:list'))) return [];
    // getAccessibleSiteIds 复用 CMS 站点 ACL；平台管理员再读取启用站点清单。
    const accessible = await getAccessibleSiteIds();
    const siteIds =
      accessible ??
      (await db.select({ id: cmsSites.id }).from(cmsSites).where(eq(cmsSites.status, 'enabled'))).map((row) => row.id);
    if (siteIds.length === 0) return [];
    const rows = await searchCmsContentsForPalette(siteIds, q, limit);
    return rows.map((content) =>
      result({
        type: 'cms-content',
        id: String(content.id),
        title: content.title,
        subtitle: [content.siteName, content.channelName, content.contentType].filter(Boolean).join(' · '),
        description: [content.status, content.author].filter(Boolean).join(' · '),
        icon: 'FileText',
        route: `/cms/contents/edit?id=${content.id}&siteId=${content.siteId}`,
        highlights: [{ field: 'title', text: content.title }],
      }),
    );
  },
};
