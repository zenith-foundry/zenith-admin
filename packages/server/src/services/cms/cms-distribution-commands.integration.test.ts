import { randomUUID } from 'node:crypto';
import { afterAll, describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { db, closeDb } from '../../db';
import { withSystemDbScope } from '../../db/scope';
import { runWithCurrentUser } from '../../lib/context';
import { cmsSites, cmsChannels, cmsDistributionRules, cmsContents, users } from '../../db/schema';
import { TaskCancelledError } from '../../lib/task-center';
import {
  createCmsDistributionRule,
  updateCmsDistributionRule,
  setCmsDistributionRuleStatus,
} from './cms-distributions-rules.service';
import { assertDistributionRuleFence } from './cms-distributions-sync.service';
import { updateCmsDistributionRuleSchema } from '@zenith/shared/cms';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('CMS distribution commands on PostgreSQL', () => {
  afterAll(async () => {
    await closeDb();
  });
  it('serializes edits, toggles and late writes for scheduled, mapping and copy rules', async () => {
    const target = new URL(url!);
    if (
      target.pathname !== '/zenith_review' ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) ||
      process.env.DATABASE_URL !== url
    )
      throw new Error('Requires isolated local zenith_review');
    await withSystemDbScope('CMS distribution integration', async () => {
      const key = randomUUID().slice(0, 8);
      const [admin] = await db
        .insert(users)
        .values({
          username: 'qa-distribution-' + key,
          nickname: 'CMS QA',
          password: 'not-a-login',
          userDataScope: 'all',
        })
        .returning();
      const [source, target] = await db
        .insert(cmsSites)
        .values(['from', 'to'].map((x) => ({ name: 'CMS-QA ' + x, code: 'qa-' + key + '-' + x })))
        .returning();
      const [from, to] = await db
        .insert(cmsChannels)
        .values(
          [source, target].map((site) => ({
            siteId: site.id,
            name: 'CMS QA',
            code: 'qa-news',
            slug: 'qa-news',
            path: 'qa-news',
          })),
        )
        .returning();
      await runWithCurrentUser(
        { userId: admin.id, username: admin.username, roles: ['super_admin'], tenantId: null },
        async () => {
          for (const mode of ['copy', 'mapping', 'scheduled'] as const) {
            const current = await createCmsDistributionRule({
              name: 'QA ' + key + ' ' + mode,
              sourceSiteId: source.id,
              sourceChannelId: from.id,
              targetSiteId: target.id,
              targetChannelId: to.id,
              mode,
              scheduleCron: mode === 'scheduled' ? '0 9 * * *' : null,
            });
            const change = async (expectedRevision: number, status: 'enabled' | 'disabled') =>
              setCmsDistributionRuleStatus(current.id, { expectedRevision, status });
            const off = await change(current.revision, 'disabled');
            expect(off).toMatchObject({ revision: current.revision + 1, nextRunAt: null, status: 'disabled' });
            expect((await change(off.revision, 'disabled')).revision).toBe(off.revision);
            await expect(change(current.revision, 'enabled')).rejects.toMatchObject({ status: 409 });
            const on = await change(off.revision, 'enabled');
            expect(Boolean(on.nextRunAt)).toBe(mode === 'scheduled');
            const row = await db
              .insert(cmsContents)
              .values({
                siteId: target.id,
                channelId: to.id,
                title: 'CMS-QA ' + key + ' target ' + mode,
                slug: 'distributed-' + key + '-' + mode,
                distributionRuleId: current.id,
              })
              .returning();
            const policy = await updateCmsDistributionRule(
              current.id,
              updateCmsDistributionRuleSchema.parse({
                expectedRevision: on.revision,
                name: 'QA renamed ' + mode,
                remark: 'QA',
                filters: { keyword: 'test' },
              }),
            );
            expect(policy).toMatchObject({
              mode,
              sourceSiteId: source.id,
              targetSiteId: target.id,
              revision: on.revision + 1,
              filters: { keyword: 'test', statuses: ['published'] },
            });
            expect(policy.nextRunAt).toBe(on.nextRunAt);
            if (mode === 'scheduled') {
              await expect(
                updateCmsDistributionRule(current.id, { expectedRevision: policy.revision, scheduleCron: null }),
              ).rejects.toMatchObject({ status: 400 });
            } else {
              await expect(
                updateCmsDistributionRule(current.id, { expectedRevision: policy.revision, scheduleCron: '0 8 * * *' }),
              ).rejects.toMatchObject({ status: 400 });
            }
            const race = await Promise.allSettled([
              change(policy.revision, 'disabled'),
              updateCmsDistributionRule(current.id, { expectedRevision: policy.revision, remark: 'concurrent' }),
            ]);
            expect(race.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
            expect(race).toContainEqual(
              expect.objectContaining({ status: 'rejected', reason: expect.objectContaining({ status: 409 }) }),
            );
            const [latest] = await db
              .select()
              .from(cmsDistributionRules)
              .where(eq(cmsDistributionRules.id, current.id));
            expect(latest.revision).toBe(policy.revision + 1);
            await expect(
              db.transaction((tx) => assertDistributionRuleFence(current.id, policy.revision, tx)),
            ).rejects.toBeInstanceOf(TaskCancelledError);
            if (latest.status === 'enabled') await change(latest.revision, 'disabled');
            const [item] = await db.select().from(cmsContents).where(eq(cmsContents.id, row[0].id));
            expect(item.distributionRuleId).toBe(current.id);
            const [stopped] = await db
              .select()
              .from(cmsDistributionRules)
              .where(eq(cmsDistributionRules.id, current.id));
            expect(stopped.nextRunAt).toBeNull();
            await expect(
              db.transaction((tx) => assertDistributionRuleFence(current.id, stopped.revision, tx)),
            ).rejects.toBeInstanceOf(TaskCancelledError);
          }
        },
      );
    });
  }, 40000);
});
