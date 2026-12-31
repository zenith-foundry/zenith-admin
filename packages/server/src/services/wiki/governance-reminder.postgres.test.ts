import { afterAll, describe, expect, it } from 'vitest';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { closeDb, db } from '../../db';
import { notificationOutbox, users, wikiDocs, wikiSpaces } from '../../db/schema';
import { withSystemDbScope } from '../../db/scope';
import { runWithCurrentUser } from '../../lib/context';
import { remindGovernanceOwners } from './governance.service';

const url = process.env.BULK_PERFORMANCE_TEST_DATABASE_URL;
const integration = url && /^\/zenith_workflow_qa_[0-9]+$/.test(new URL(url).pathname) ? describe : describe.skip;

integration('Wiki governance batch on PostgreSQL', () => {
  afterAll(closeDb);

  it('queues at most one notice per eligible document across two submissions of 200 IDs', async () => {
    await withSystemDbScope('wiki-bulk-qa', async () => {
      const [{ id: ownerId }] = await db
        .insert(users)
        .values({
          username: `wiki-bulk-${process.pid}`,
          nickname: 'Wiki QA',
          password: 'unused-test-fixture',
        })
        .returning({ id: users.id });
      const [publicSpace, privateSpace] = await db
        .insert(wikiSpaces)
        .values([{ name: 'Wiki bulk public' }, { name: 'Wiki bulk private', visibility: 'private' }])
        .returning({ id: wikiSpaces.id });
      const ids = (
        await db
          .insert(wikiDocs)
          .values(
            Array.from({ length: 200 }, (_, index) => ({
              spaceId: index === 199 ? privateSpace.id : publicSpace.id,
              title: `QA document ${index}`,
              ownerId,
            })),
          )
          .returning({ id: wikiDocs.id })
      ).map((row) => row.id);
      const reminder = () =>
        runWithCurrentUser({ userId: ownerId, username: 'wiki-bulk', tenantId: null, roles: ['super_admin'] }, () =>
          remindGovernanceOwners(ids),
        );
      await expect(reminder()).resolves.toBe(1);
      await expect(reminder()).resolves.toBe(0);
      const delivered = await db.$count(
        notificationOutbox,
        and(
          eq(notificationOutbox.eventKey, 'wiki.governance.maintenance_due'),
          inArray(sql<number>`(${notificationOutbox.vars}->>'docId')::integer`, ids),
        ),
      );
      expect(delivered).toBe(199);
    });
  });
});
