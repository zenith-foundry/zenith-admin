import { afterAll, describe, expect, it } from 'vitest';
import { closeDb, db } from '../../db';
import { driveNodes, driveSpaces } from '../../db/schema';
import { withSystemDbScope } from '../../db/scope';
import { EMPTY_SUBJECTS } from './drive-acl';
import { ensureNodesWithinShare, loadAccessibleSubtrees } from './drive-subtree';

const url = process.env.BULK_PERFORMANCE_TEST_DATABASE_URL;
const integration = url && /^\/zenith_workflow_qa_[0-9]+$/.test(new URL(url).pathname) ? describe : describe.skip;

integration('Drive batch subtree reads on PostgreSQL', () => {
  afterAll(closeDb);

  it('reads 200 shared selections and preserves overlapping trees without admitting other roots', async () => {
    await withSystemDbScope('drive-bulk-qa', async () => {
      const [space] = await db.insert(driveSpaces).values({ type: 'team', name: 'Drive bulk QA' }).returning();
      const [root, other] = await db
        .insert(driveNodes)
        .values([
          { spaceId: space.id, type: 'folder', name: 'Shared' },
          { spaceId: space.id, type: 'folder', name: 'Outside' },
        ])
        .returning();
      const children = await db
        .insert(driveNodes)
        .values(
          Array.from({ length: 199 }, (_, index) => ({
            spaceId: space.id,
            parentId: root.id,
            ancestorIds: [root.id],
            type: 'folder' as const,
            depth: 1,
            name: `Folder ${index}`,
          })),
        )
        .returning();
      const subject = { ...EMPTY_SUBJECTS, userId: 1, isAdmin: true };
      const selected = [root, ...children].map(({ id }) => id);
      expect((await ensureNodesWithinShare(db, root, selected, subject, 'downloader')).map(({ id }) => id)).toEqual(
        selected,
      );
      const subtrees = await loadAccessibleSubtrees(selected, 'downloader', subject, db, root.tenantId);
      expect(subtrees[0].map(({ id }) => id)).toEqual(selected);
      expect(subtrees.slice(1).every((tree) => tree.length === 1)).toBe(true);
      await expect(
        ensureNodesWithinShare(db, root, [...selected.slice(0, 199), other.id], subject, 'downloader'),
      ).rejects.toMatchObject({ status: 404 });
    });
  });
});
