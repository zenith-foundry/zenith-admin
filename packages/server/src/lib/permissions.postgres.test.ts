import { afterAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { closeDb, db } from '../db';
import { identityUserPermissions, users } from '../db/schema';
import { withSystemDbScope } from '../db/scope';
import { getUserPermissions } from './permissions';

const url = process.env.PERMISSION_TEST_DATABASE_URL;
const integration = url && /^\/zenith_workflow_qa_[0-9]+$/.test(new URL(url).pathname) ? describe : describe.skip;

integration('permission revisions without a LISTEN connection', () => {
  afterAll(closeDb);

  it('updates a warm snapshot after a committed revocation and ignores rolled-back changes', async () => {
    await withSystemDbScope('permission-revision-qa', async () => {
      const [{ id: userId }] = await db
        .insert(users)
        .values({
          username: `permission-qa-${process.pid}`,
          nickname: 'Permission QA',
          password: 'unused-test-fixture',
        })
        .returning({ id: users.id });
      const [{ id }] = await db
        .insert(identityUserPermissions)
        .values({ userId, permissionCode: 'system:user:list', scopeKey: 'self' })
        .returning({ id: identityUserPermissions.id });
      expect(await getUserPermissions(userId)).toContain('system:user:list');
      await expect(
        db.transaction(async (tx) => {
          await tx.delete(identityUserPermissions).where(eq(identityUserPermissions.id, id));
          throw new Error('rollback');
        }),
      ).rejects.toThrow('rollback');
      expect(await getUserPermissions(userId)).toContain('system:user:list');
      await db.delete(identityUserPermissions).where(eq(identityUserPermissions.id, id));
      expect(await getUserPermissions(userId)).toEqual([]);
    });
  });
});
