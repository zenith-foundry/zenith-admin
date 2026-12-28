import { randomUUID } from 'node:crypto';
import { afterAll, describe, it, expect } from 'vitest';
import { sql, eq } from 'drizzle-orm';
import { db, withDbExecutor, closeDb } from '../../db';
import * as tables from '../../db/schema';
import { withSystemDbScope } from '../../db/scope';
import { resolveRedirect } from './cms-redirects.service';
import { withCmsPublicGeneration, withCmsGenerationTransaction } from './cms-generation-storage.service';
import {
  getPublicCmsInteractionByCode,
  submitCmsInteraction,
  getCmsInteractionPublicState,
} from './cms-interactions-forms.service';
import { getCmsInteractionStatsInternal } from './cms-interactions-stats.service';
import { countInteractionResponses } from './cms-interactions-shared';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('CMS public state boundaries', () => {
  afterAll(async () => {
    await closeDb();
  });
  it('pins routing per site, isolates command search_path and keeps ballots live across switches', async () => {
    const target = new URL(url!);
    if (
      target.pathname !== '/zenith_review' ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) ||
      process.env.DATABASE_URL !== url
    )
      throw Error('Requires isolated local zenith_review');
    await withSystemDbScope('CMS publication scope test', async () => {
      const suffix = randomUUID().slice(0, 8);
      const [site, other] = await db
        .insert(tables.cmsSites)
        .values(['root', 'other'].map((x) => ({ code: 'qa-' + suffix + '-' + x, name: 'CMS-QA-' + suffix + ' ' + x })))
        .returning();
      const siteId = site.id;
      const [poll] = await db
        .insert(tables.cmsInteractions)
        .values({
          siteId,
          code: 'poll',
          title: 'CMS-QA ballot',
          kind: 'survey',
          status: 'published',
          captchaPolicy: 'none',
          resultVisibility: 'always',
        })
        .returning();
      const [question] = await db
        .insert(tables.cmsInteractionQuestions)
        .values({ interactionId: poll.id, label: 'Text', type: 'text' })
        .returning();
      await db
        .insert(tables.cmsRedirects)
        .values(
          [siteId, other.id].map((n) => ({ siteId: n, fromPath: '/legacy', toUrl: '/live-' + n, redirectType: 302 })),
        );
      const ids: number[] = [];
      for (const path of ['old', 'next']) {
        const [release] = await db
          .insert(tables.cmsReleases)
          .values({ siteId, name: 'CMS-QA ' + path })
          .returning();
        const [deployment] = await db
          .insert(tables.cmsDeployments)
          .values({ siteId, releaseId: release.id, status: 'retired' })
          .returning();
        ids.push(deployment.id);
        await db.insert(tables.cmsDeploymentStorage).values({ deploymentId: deployment.id });
        const ns = sql.identifier('cms_generation_' + deployment.id);
        await db.execute(sql`create schema ${ns}`);
        await db.execute(sql`create table ${ns}.cms_site_projection(marker text)`);
        for (const relation of ['cms_redirects', 'cms_interactions', 'cms_interaction_questions']) {
          const name = sql.identifier(relation);
          await db.execute(sql`create table ${ns}.${name} (like public.${name} including all)`);
        }
        await db.execute(
          sql`insert into ${ns}.cms_interactions overriding system value select * from public.cms_interactions where id=${poll.id}`,
        );
        await db.execute(
          sql`insert into ${ns}.cms_interaction_questions overriding system value select * from public.cms_interaction_questions where id=${question.id}`,
        );
        await db.execute(
          sql`insert into ${ns}.cms_redirects(site_id,from_path,to_url,redirect_type) values (${siteId},'/legacy',${'/' + path},301)`,
        );
      }
      const pointer = tables.cmsSiteGenerations;
      await db.insert(pointer).values({ siteId, activeGenerationId: ids[0] });
      const online = () => withCmsPublicGeneration(siteId, () => resolveRedirect(siteId, 'legacy'));
      const sibling = () => withCmsPublicGeneration(other.id, () => resolveRedirect(other.id, 'legacy'));
      expect((await online())?.toUrl).toBe('/old');
      expect((await sibling())?.toUrl).toBe('/live-' + other.id);
      expect(
        (await withCmsGenerationTransaction(siteId, ids[1], true, () => resolveRedirect(siteId, '/legacy')))?.toUrl,
      ).toBe('/next');
      expect((await online())?.toUrl).toBe('/old');
      const meta = { memberId: null, ip: '192.0.2.60', userAgent: 'cms regression' };
      const input = { answers: { [question.id]: 'yes' } };
      const vote = async () =>
        db.transaction((tx) =>
          withDbExecutor(tx, async () => {
            const [before] = await tx.execute<{ path: string }>(sql`select current_setting('search_path') as path`);
            const definition = await getPublicCmsInteractionByCode(siteId, poll.code);
            const [after] = await tx.execute<{ path: string }>(sql`select current_setting('search_path') as path`);
            expect(after.path).toEqual(before.path);
            return submitCmsInteraction(definition!, input, meta);
          }),
        );
      const first = await vote();
      expect(first.results?.responseCount).toBe(1);
      await expect(vote()).rejects.toMatchObject({ status: 409 });
      const original = await getPublicCmsInteractionByCode(siteId, poll.code);
      for (const next of [ids[1], ids[0]]) {
        await db.update(pointer).set({ activeGenerationId: next }).where(eq(pointer.siteId, siteId));
        if (next === ids[1])
          await expect(submitCmsInteraction(original!, input, meta)).rejects.toMatchObject({ status: 409 });
        expect((await sibling())?.toUrl).toBe('/live-' + other.id);
        expect((await online())?.toUrl).toBe(next === ids[1] ? '/next' : '/old');
        const projected = await getPublicCmsInteractionByCode(siteId, poll.code);
        const visible = await getCmsInteractionPublicState(projected!, meta);
        expect(visible.results?.responseCount).toBe(1);
        const summary = await getCmsInteractionStatsInternal(poll.id);
        expect(summary.responseCount).toBe(1);
        expect(summary.questions[0].answered).toBe(1);
      }
      expect((await countInteractionResponses([poll.id])).get(poll.id)).toBe(1);
      await db.update(tables.cmsInteractions).set({ status: 'closed' }).where(eq(tables.cmsInteractions.id, poll.id));
      await expect(vote()).rejects.toMatchObject({ status: 400 });
    });
  });
});
