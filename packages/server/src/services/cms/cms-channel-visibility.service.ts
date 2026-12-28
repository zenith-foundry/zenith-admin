import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import type { DbExecutor } from '../../db/types';
import { cmsChannels, type CmsChannelRow } from '../../db/schema';
import { memoCmsBuild, memoCmsRender } from './cms-build-context';

import { resolveEffectivelyEnabledChannelIds } from '@zenith/shared/cms';
export { resolveEffectivelyEnabledChannelIds } from '@zenith/shared/cms';

const cmsDetailChannelColumns = {
  id: cmsChannels.id,
  parentId: cmsChannels.parentId,
  path: cmsChannels.path,
  name: cmsChannels.name,
  detailPathRule: cmsChannels.detailPathRule,
  detailTemplate: cmsChannels.detailTemplate,
  modelId: cmsChannels.modelId,
  seoDescription: cmsChannels.seoDescription,
  image: cmsChannels.image,
};

export type CmsDetailChannel = Pick<CmsChannelRow, keyof typeof cmsDetailChannelColumns>;

export async function getEffectivelyEnabledCmsChannelIds(
  siteId: number,
  executor: DbExecutor = db,
): Promise<Set<number>> {
  const key = `enabled-channels:${siteId}`;
  const load = () =>
    memoCmsBuild(key, async () => {
      const rows = await executor
        .select({
          id: cmsChannels.id,
          parentId: cmsChannels.parentId,
          status: cmsChannels.status,
        })
        .from(cmsChannels)
        .where(eq(cmsChannels.siteId, siteId));
      return resolveEffectivelyEnabledChannelIds(rows);
    });
  return new Set(await (executor === db ? memoCmsRender(key, load) : load()));
}

export async function isCmsChannelEffectivelyEnabled(
  siteId: number,
  channelId: number,
  executor: DbExecutor = db,
): Promise<boolean> {
  const ids = await getEffectivelyEnabledCmsChannelIds(siteId, executor);
  return ids.has(channelId);
}

/** 详情目录最多附加年、月、日三段，优先匹配真实存在的最长栏目路径。 */
export async function findChannelByPathPrefix(siteId: number, dir: string): Promise<CmsDetailChannel | null> {
  return memoCmsBuild(`channel-path-prefix:${siteId}:${dir}`, async () => {
    const segments = dir.split('/');
    const maxCandidates = Math.min(segments.length, 4);
    const paths = Array.from({ length: maxCandidates }, (_, i) => segments.slice(0, segments.length - i).join('/'));
    const rows = await db
      .select(cmsDetailChannelColumns)
      .from(cmsChannels)
      .where(and(eq(cmsChannels.siteId, siteId), eq(cmsChannels.status, 'enabled'), inArray(cmsChannels.path, paths)));
    if (rows.length === 0) return null;

    const enabled = await getEffectivelyEnabledCmsChannelIds(siteId);
    const byPath = new Map(rows.filter((row) => enabled.has(row.id)).map((row) => [row.path, row]));
    for (const path of paths) {
      const channel = byPath.get(path);
      if (channel) return channel;
    }
    return null;
  });
}
