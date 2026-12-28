import { and, eq, inArray, or, sql } from 'drizzle-orm';
import type { CmsContentPublishSnapshot } from '@zenith/shared/cms';
import type { DbExecutor } from '../../db/types';
import { asyncTasks, cmsChannels, cmsPublishArtifacts, type CmsContentRow } from '../../db/schema';
import { contentUrl, splitBodyPages } from './cms-render.service';
import type { CmsUrlChannel } from './cms-urls';

export function buildCmsContentSnapshotPaths(
  content: Pick<CmsContentRow, 'id' | 'slug' | 'staticPath' | 'publishedAt' | 'createdAt'>,
  channel: CmsUrlChannel,
  bodyPages: number,
): string[] {
  return Array.from({ length: bodyPages }, (_, index) =>
    contentUrl('', channel, content, index + 1).replace(/^\/+/, ''),
  );
}

async function bodyPageCount(_executor: DbExecutor, row: CmsContentRow): Promise<number> {
  return splitBodyPages(row.body).length;
}

export interface CaptureCmsPublishSnapshotOptions {
  build?: boolean;
  purged?: boolean;
  includeExistingArtifacts?: boolean;
  refreshChannelIds?: number[];
}

export type CmsContentPublishSnapshotCapture = {
  snapshot: CmsContentPublishSnapshot;
  deletePaths: string[];
};

function pendingPathsFromTask(payload: unknown): string[] {
  const task = payload as { deletePaths?: unknown; contentSnapshots?: unknown } | null;
  if (!task || typeof task !== 'object') return [];
  const deleted = Array.isArray(task.deletePaths)
    ? task.deletePaths.filter((item): item is string => typeof item === 'string')
    : [];
  const built = Array.isArray(task.contentSnapshots)
    ? task.contentSnapshots.flatMap((snapshot) => {
        if (!snapshot || typeof snapshot !== 'object') return [];
        const list = (snapshot as { paths?: unknown }).paths;
        return Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string') : [];
      })
    : [];
  return [...deleted, ...built];
}

/**
 * 批量捕获发布快照：栏目、已有产物与在途发布任务各一次查询，
 * 供回收/彻底删除/归档等批量内容操作复用，避免在事务内逐行 N+1。
 */
export async function captureCmsContentPublishSnapshots(
  executor: DbExecutor,
  rows: readonly CmsContentRow[],
  options?: CaptureCmsPublishSnapshotOptions,
): Promise<Map<number, CmsContentPublishSnapshotCapture>> {
  const result = new Map<number, CmsContentPublishSnapshotCapture>();
  if (rows.length === 0) return result;
  const rowIds = [...new Set(rows.map((row) => row.id))];
  const channelIds = [...new Set(rows.map((row) => row.channelId))];
  const channels = await executor
    .select({ id: cmsChannels.id, path: cmsChannels.path, detailPathRule: cmsChannels.detailPathRule })
    .from(cmsChannels)
    .where(inArray(cmsChannels.id, channelIds));
  const channelById = new Map(channels.map((channel) => [channel.id, channel]));

  const existingArtifacts = new Map<string, string[]>();
  const pendingPathsByContent = new Map<number, string[]>();
  if (options?.includeExistingArtifacts) {
    const [artifacts, pendingTasks] = await Promise.all([
      executor
        .select({
          siteId: cmsPublishArtifacts.siteId,
          contentId: cmsPublishArtifacts.contentId,
          path: cmsPublishArtifacts.path,
        })
        .from(cmsPublishArtifacts)
        .where(and(inArray(cmsPublishArtifacts.contentId, rowIds), eq(cmsPublishArtifacts.status, 'generated'))),
      executor
        .select({ payload: asyncTasks.payload })
        .from(asyncTasks)
        .where(
          and(
            eq(asyncTasks.taskType, 'cms-publish-build'),
            sql`${asyncTasks.status} in ('pending', 'running')`,
            or(...rowIds.map((id) => sql`(${asyncTasks.payload}->'contentIds') @> ${JSON.stringify([id])}::jsonb`)),
          ),
        ),
    ]);
    for (const artifact of artifacts) {
      const key = `${artifact.siteId}:${artifact.contentId}`;
      const list = existingArtifacts.get(key);
      if (list) list.push(artifact.path);
      else existingArtifacts.set(key, [artifact.path]);
    }
    const rowIdSet = new Set(rowIds);
    for (const task of pendingTasks) {
      const payload = task.payload as { contentIds?: unknown } | null;
      const contentIds = Array.isArray(payload?.contentIds)
        ? payload.contentIds
            .map((id) => Number(id))
            .filter((id): id is number => Number.isInteger(id) && rowIdSet.has(id))
        : [];
      if (contentIds.length === 0) continue;
      const paths = pendingPathsFromTask(task.payload);
      for (const contentId of contentIds) {
        const list = pendingPathsByContent.get(contentId);
        if (list) list.push(...paths);
        else pendingPathsByContent.set(contentId, [...paths]);
      }
    }
  }

  for (const row of rows) {
    const channel = channelById.get(row.channelId);
    if (!channel) throw new Error(`内容 #${row.id} 的栏目不存在`);
    const bodyPages = await bodyPageCount(executor, row);
    const paths = buildCmsContentSnapshotPaths(row, channel, bodyPages);
    const existing = existingArtifacts.get(`${row.siteId}:${row.id}`) ?? [];
    const pendingPaths = pendingPathsByContent.get(row.id) ?? [];
    const deletePaths = [...new Set([...paths, ...existing, ...pendingPaths])].sort();
    result.set(row.id, {
      snapshot: {
        contentId: row.id,
        siteId: row.siteId,
        contentVersion: row.version,
        channelId: row.channelId,
        channelPath: channel.path,
        slug: String(row.slug ?? row.id),
        bodyPages,
        build: options?.build ?? (row.status === 'published' && !row.deletedAt && !row.externalLink?.trim()),
        purged: options?.purged,
        paths,
        refreshChannelIds: [...new Set(options?.refreshChannelIds ?? [row.channelId])].sort((a, b) => a - b),
      },
      deletePaths,
    });
  }
  return result;
}

export async function captureCmsContentPublishSnapshot(
  executor: DbExecutor,
  row: CmsContentRow,
  options?: CaptureCmsPublishSnapshotOptions,
): Promise<{ snapshot: CmsContentPublishSnapshot; deletePaths: string[] }> {
  const [channel] = await executor
    .select({ id: cmsChannels.id, path: cmsChannels.path, detailPathRule: cmsChannels.detailPathRule })
    .from(cmsChannels)
    .where(eq(cmsChannels.id, row.channelId))
    .limit(1);
  if (!channel) throw new Error(`内容 #${row.id} 的栏目不存在`);
  const bodyPages = await bodyPageCount(executor, row);
  const paths = buildCmsContentSnapshotPaths(row, channel, bodyPages);
  const existing = options?.includeExistingArtifacts
    ? await executor
        .select({ path: cmsPublishArtifacts.path })
        .from(cmsPublishArtifacts)
        .where(
          and(
            eq(cmsPublishArtifacts.siteId, row.siteId),
            eq(cmsPublishArtifacts.contentId, row.id),
            eq(cmsPublishArtifacts.status, 'generated'),
          ),
        )
    : [];
  const pendingTasks = options?.includeExistingArtifacts
    ? await executor
        .select({ payload: asyncTasks.payload })
        .from(asyncTasks)
        .where(
          and(
            eq(asyncTasks.taskType, 'cms-publish-build'),
            sql`${asyncTasks.status} in ('pending', 'running')`,
            sql`(${asyncTasks.payload}->'contentIds') @> ${JSON.stringify([row.id])}::jsonb`,
          ),
        )
    : [];
  const pendingPaths = pendingTasks.flatMap(({ payload }) => {
    const task = payload as unknown as { deletePaths?: unknown; contentSnapshots?: unknown };
    const deleted = Array.isArray(task.deletePaths)
      ? task.deletePaths.filter((item): item is string => typeof item === 'string')
      : [];
    const built = Array.isArray(task.contentSnapshots)
      ? task.contentSnapshots.flatMap((snapshot) => {
          if (!snapshot || typeof snapshot !== 'object') return [];
          const list = (snapshot as { paths?: unknown }).paths;
          return Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string') : [];
        })
      : [];
    return [...deleted, ...built];
  });
  const deletePaths = [...new Set([...paths, ...existing.map((artifact) => artifact.path), ...pendingPaths])].sort();
  return {
    snapshot: {
      contentId: row.id,
      siteId: row.siteId,
      contentVersion: row.version,
      channelId: row.channelId,
      channelPath: channel.path,
      slug: String(row.slug ?? row.id),
      bodyPages,
      build: options?.build ?? (row.status === 'published' && !row.deletedAt && !row.externalLink?.trim()),
      purged: options?.purged,
      paths,
      refreshChannelIds: [...new Set(options?.refreshChannelIds ?? [row.channelId])].sort((a, b) => a - b),
    },
    deletePaths,
  };
}
