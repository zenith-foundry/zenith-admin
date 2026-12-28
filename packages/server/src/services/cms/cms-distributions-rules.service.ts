import { requireRow } from '../../lib/db-assert';
import type { QueryOutputOf } from '@zenith/shared/core';
import { buildListResult } from '../../lib/list-query';
import { and, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { createCmsDistributionRuleSchema, cmsDistributionContract } from '@zenith/shared/cms';
import type {
  CmsDistributionFilters,
  CmsDistributionMode,
  CreateCmsDistributionRuleInput,
  UpdateCmsDistributionRuleInput,
  SetCmsDistributionRuleStatusInput,
} from '@zenith/shared/cms';
import { db, withDbExecutor } from '../../db';
import { isDeepStrictEqual } from 'node:util';
import { cmsContents, cmsDistributionRules, cmsSites, type CmsDistributionRuleRow } from '../../db/schema';
import type { AsyncTask } from '@zenith/shared/tasks';
import { acquireCmsSitePublishLock } from './cms-site-publish-lock.service';
import { enqueueCmsPublishOutboxes, insertCmsSiteRefsRebuildOutbox } from './cms-publish-outbox.service';
import { syncCmsResourceRefs } from './cms-resource-refs.service';
import { logContentOp } from './cms-content-op-logs.service';
import { formatNullableDateTime, formatTimestamps } from '../../lib/datetime';
import { pageOffset } from '../../lib/pagination';
import { buildWhere, keywordCondition } from '../../lib/where-helpers';
import { assertChannelAccess, ensureCmsChannelExists } from './cms-channels.service';
import { assertSiteAccess, ensureCmsSiteExists, getAccessibleSiteIds } from './cms-sites.service';
import { assertCmsDistributionScope } from './cms-distribution-policy';
import { getEffectivelyEnabledCmsChannelIds } from './cms-channel-visibility.service';
import { ensureRuleAccessible, nextSchedule, normalizedFilters } from './cms-distributions-shared';

async function validateRuleScope(input: {
  sourceSiteId: number;
  sourceChannelId: number | null;
  targetSiteId: number;
  targetChannelId: number;
  mode: CmsDistributionMode;
  scheduleCron: string | null;
  filters: CmsDistributionFilters;
}) {
  assertCmsDistributionScope(input);
  const [sourceSite, targetSite, targetChannel] = await Promise.all([
    ensureCmsSiteExists(input.sourceSiteId),
    ensureCmsSiteExists(input.targetSiteId),
    ensureCmsChannelExists(input.targetChannelId),
  ]);
  await assertSiteAccess(sourceSite.id);
  await assertSiteAccess(targetSite.id);
  await assertChannelAccess(targetChannel.id);
  if (sourceSite.status !== 'enabled' || targetSite.status !== 'enabled') {
    throw new HTTPException(400, { message: '来源站点与目标站点必须均为启用状态' });
  }
  if (targetChannel.siteId !== targetSite.id) {
    throw new HTTPException(400, { message: '目标栏目不属于目标站点' });
  }
  if (
    targetChannel.type !== 'list' ||
    targetChannel.status !== 'enabled' ||
    !(await getEffectivelyEnabledCmsChannelIds(targetSite.id)).has(targetChannel.id)
  ) {
    throw new HTTPException(400, { message: '目标栏目必须是有效启用的列表栏目' });
  }
  if (input.sourceChannelId != null) {
    const sourceChannel = await ensureCmsChannelExists(input.sourceChannelId);
    await assertChannelAccess(sourceChannel.id);
    if (sourceChannel.siteId !== sourceSite.id) {
      throw new HTTPException(400, { message: '来源栏目不属于来源站点' });
    }
    if (
      sourceChannel.type !== 'list' ||
      sourceChannel.status !== 'enabled' ||
      !(await getEffectivelyEnabledCmsChannelIds(sourceSite.id)).has(sourceChannel.id)
    ) {
      throw new HTTPException(400, { message: '来源栏目必须是有效启用的列表栏目' });
    }
  }
}

function mapRule(
  row: CmsDistributionRuleRow & {
    sourceSite: { name: string };
    sourceChannel?: { name: string } | null;
    targetSite: { name: string };
    targetChannel: { name: string };
  },
) {
  return {
    id: row.id,
    name: row.name,
    sourceSiteId: row.sourceSiteId,
    sourceSiteName: row.sourceSite.name,
    sourceChannelId: row.sourceChannelId ?? null,
    sourceChannelName: row.sourceChannel?.name ?? null,
    targetSiteId: row.targetSiteId,
    targetSiteName: row.targetSite.name,
    targetChannelId: row.targetChannelId,
    targetChannelName: row.targetChannel.name,
    mode: row.mode,
    conflictStrategy: row.conflictStrategy,
    filters: normalizedFilters(row.filters),
    scheduleCron: row.scheduleCron ?? null,
    nextRunAt: formatNullableDateTime(row.nextRunAt),
    lastRunAt: formatNullableDateTime(row.lastRunAt),
    status: row.status,
    revision: row.revision,
    remark: row.remark ?? null,
    createdBy: row.createdBy ?? null,
    updatedBy: row.updatedBy ?? null,
    ...formatTimestamps(row),
  };
}

async function ruleAccessConditions(): Promise<(SQL | undefined)[]> {
  const accessible = await getAccessibleSiteIds();
  if (accessible === null) return [];
  if (accessible.length === 0) return [sql`false`];
  return [
    inArray(cmsDistributionRules.sourceSiteId, accessible),
    inArray(cmsDistributionRules.targetSiteId, accessible),
  ];
}

export async function listCmsDistributionRules(query: QueryOutputOf<typeof cmsDistributionContract.list>) {
  const accessConditions = await ruleAccessConditions();
  if (query.sourceSiteId) await assertSiteAccess(query.sourceSiteId);
  if (query.targetSiteId) await assertSiteAccess(query.targetSiteId);
  const where = buildWhere(
    ...accessConditions,
    keywordCondition(query.keyword, [cmsDistributionRules.name], 'ilike'),
    query.sourceSiteId ? eq(cmsDistributionRules.sourceSiteId, query.sourceSiteId) : undefined,
    query.targetSiteId ? eq(cmsDistributionRules.targetSiteId, query.targetSiteId) : undefined,
    query.mode ? eq(cmsDistributionRules.mode, query.mode) : undefined,
    query.status ? eq(cmsDistributionRules.status, query.status) : undefined,
  );
  return buildListResult({
    page: query.page,
    pageSize: query.pageSize,
    count: () => db.$count(cmsDistributionRules, where),
    rows: () =>
      db.query.cmsDistributionRules.findMany({
        where,
        with: {
          sourceSite: { columns: { name: true } },
          sourceChannel: { columns: { name: true } },
          targetSite: { columns: { name: true } },
          targetChannel: { columns: { name: true } },
        },
        orderBy: [desc(cmsDistributionRules.id)],
        limit: query.pageSize,
        offset: pageOffset(query.page, query.pageSize),
      }),
    map: mapRule,
  });
}

export async function getCmsDistributionRule(id: number) {
  return mapRule(await ensureRuleAccessible(id));
}

export async function createCmsDistributionRule(input: CreateCmsDistributionRuleInput) {
  const filters = normalizedFilters(input.filters);
  const scope = {
    sourceSiteId: input.sourceSiteId,
    sourceChannelId: input.sourceChannelId ?? null,
    targetSiteId: input.targetSiteId,
    targetChannelId: input.targetChannelId,
    mode: input.mode ?? 'copy',
    scheduleCron: input.scheduleCron ?? null,
    filters,
  };
  await validateRuleScope(scope);
  const [row] = await db
    .insert(cmsDistributionRules)
    .values({
      name: input.name.trim(),
      ...scope,
      conflictStrategy: input.conflictStrategy ?? 'skip',
      nextRunAt: input.status !== 'disabled' && scope.mode === 'scheduled' ? nextSchedule(scope.scheduleCron) : null,
      status: input.status ?? 'enabled',
      remark: input.remark ?? null,
    })
    .returning();
  return getCmsDistributionRule(row.id);
}

export function updateCmsDistributionRule(id: number, input: UpdateCmsDistributionRuleInput) {
  return changeDistributionRule(id, input.expectedRevision, { kind: 'policy', input });
}

export function setCmsDistributionRuleStatus(id: number, input: SetCmsDistributionRuleStatusInput) {
  return changeDistributionRule(id, input.expectedRevision, { kind: 'status', status: input.status });
}

type RuleChange =
  | { kind: 'policy'; input: UpdateCmsDistributionRuleInput }
  | { kind: 'status'; status: SetCmsDistributionRuleStatusInput['status'] };

async function changeDistributionRule(id: number, expectedRevision: number, change: RuleChange) {
  return db.transaction((tx) =>
    withDbExecutor(tx, async () => {
      const [locked] = await tx
        .select()
        .from(cmsDistributionRules)
        .where(eq(cmsDistributionRules.id, id))
        .for('update')
        .limit(1);
      const rule = requireRow(locked, '分发规则不存在');
      await ensureRuleAccessible(id);
      if (rule.revision !== expectedRevision)
        throw new HTTPException(409, { message: '分发规则已被其他操作更新，请刷新后重试' });
      const current = {
        name: rule.name,
        conflictStrategy: rule.conflictStrategy,
        filters: normalizedFilters(rule.filters),
        scheduleCron: rule.scheduleCron,
        remark: rule.remark,
        status: rule.status,
      };
      const values =
        change.kind === 'status'
          ? { ...current, status: change.status }
          : {
              ...current,
              name: change.input.name ?? current.name,
              conflictStrategy: change.input.conflictStrategy ?? current.conflictStrategy,
              filters:
                change.input.filters === undefined
                  ? current.filters
                  : normalizedFilters({ ...current.filters, ...change.input.filters }),
              scheduleCron: change.input.scheduleCron === undefined ? current.scheduleCron : change.input.scheduleCron,
              remark: change.input.remark === undefined ? current.remark : change.input.remark,
            };
      const { sourceSiteId, sourceChannelId, targetSiteId, targetChannelId, mode } = rule;
      const config = createCmsDistributionRuleSchema.safeParse({
        sourceSiteId,
        sourceChannelId,
        targetSiteId,
        targetChannelId,
        mode,
        ...values,
      });
      if (!config.success) throw new HTTPException(400, { message: config.error.issues[0]?.message ?? '分发规则无效' });
      if (values.status === 'enabled') await validateRuleScope(config.data);
      const schedule = mode === 'scheduled' ? nextSchedule(values.scheduleCron) : null;
      if (isDeepStrictEqual(values, current)) return getCmsDistributionRule(id);
      const nextRunAt =
        values.status === 'disabled'
          ? null
          : values.scheduleCron === current.scheduleCron && current.status === 'enabled'
            ? rule.nextRunAt
            : schedule;
      const [changed] = await tx
        .update(cmsDistributionRules)
        .set({ ...values, nextRunAt, revision: expectedRevision + 1 })
        .where(and(eq(cmsDistributionRules.id, id), eq(cmsDistributionRules.revision, expectedRevision)))
        .returning({ id: cmsDistributionRules.id });
      requireRow(changed, '分发规则已变化，请刷新后重试', 409);
      return getCmsDistributionRule(id);
    }),
  );
}

export async function deleteCmsDistributionRule(id: number): Promise<void> {
  await ensureRuleAccessible(id);
  const result = await db.transaction(async (tx) => {
    const initialRule = await tx.select().from(cmsDistributionRules).where(eq(cmsDistributionRules.id, id)).limit(1);
    const rule = initialRule[0];
    requireRow(rule, '分发规则不存在');
    await acquireCmsSitePublishLock(tx, rule.targetSiteId);
    const [lockedRule] = await tx
      .select()
      .from(cmsDistributionRules)
      .where(eq(cmsDistributionRules.id, id))
      .for('update')
      .limit(1);
    requireRow(lockedRule, '分发规则不存在');
    if (lockedRule.targetSiteId !== rule.targetSiteId)
      throw new HTTPException(409, { message: '分发规则目标站点已变化，请重试' });
    const [lockedSite] = await tx
      .select()
      .from(cmsSites)
      .where(eq(cmsSites.id, rule.targetSiteId))
      .for('update')
      .limit(1);
    requireRow(lockedSite, '目标站点不存在');
    const materialized = await tx
      .select()
      .from(cmsContents)
      .where(and(eq(cmsContents.distributionRuleId, id), eq(cmsContents.siteId, rule.targetSiteId)))
      .for('update');
    const lockedMapping = materialized.find((content) => content.mappingSourceId != null && content.lockedAt);
    if (lockedMapping) {
      throw new HTTPException(423, {
        message: `映射内容 #${lockedMapping.id} 已锁定，不能删除规则并解除映射`,
      });
    }
    for (const content of materialized) {
      if (content.mappingSourceId == null) {
        await tx
          .update(cmsContents)
          .set({
            distributionRuleId: null,
            distributionSourceId: null,
            distributionSourceVersion: null,
            version: sql`${cmsContents.version} + 1`,
          })
          .where(eq(cmsContents.id, content.id));
        continue;
      }
      const [materializedRow] = await tx
        .update(cmsContents)
        .set({
          mappingSourceId: null,
          distributionRuleId: null,
          distributionSourceId: null,
          distributionSourceVersion: null,
          version: sql`${cmsContents.version} + 1`,
        })
        .where(eq(cmsContents.id, content.id))
        .returning();
      // 正文从来源转移到本行，引用索引要跟着搬家，否则来源删除后素材被判为孤立
      if (materializedRow) {
        await syncCmsResourceRefs(tx, 'content', materializedRow.id, materializedRow.siteId, materializedRow);
      }
      await logContentOp(tx, content.id, 'updated', `分发规则 #${id} 删除，映射已物化为独立内容`);
    }
    const [deleted] = await tx.delete(cmsDistributionRules).where(eq(cmsDistributionRules.id, id)).returning();
    requireRow(deleted, '分发规则不存在');
    const publicRows = materialized.filter(
      (content) => content.status === 'published' && content.deletedAt == null && content.archivedAt == null,
    );
    const tasks: AsyncTask[] = [];
    if (publicRows.length > 0) {
      tasks.push(
        await insertCmsSiteRefsRebuildOutbox(
          tx,
          lockedSite,
          '分发规则删除后内容物化',
          `site:${rule.targetSiteId}:distribution-delete:${id}:${lockedSite.publicRevision + 1}`,
        ),
      );
    }
    return { tasks };
  });
  if (result.tasks.length > 0) await enqueueCmsPublishOutboxes(result.tasks, '分发规则删除');
}
