import { wikiGovernanceContract } from '@zenith/shared/wiki';
import { workflowJobBatchIdsSchema } from '@zenith/shared/workflow';
import { HTTPException } from 'hono/http-exception';
import { eq } from 'drizzle-orm';
import type { Permission } from '@zenith/shared/core';
import { SUPER_ADMIN_CODE } from '@zenith/shared/identity';
import { readSnapshot } from '../../db';
import { withSystemDbScope } from '../../db/scope';
import { users, tenants } from '../../db/schema';
import { currentUser, runWithCurrentUser } from '../../lib/context';
import { getUserEffectiveAccess } from '../../lib/permissions';
import { isTenantActive } from '../../lib/tenant';
import { remindGovernanceOwners } from '../wiki/governance.service';
import { batchSkipWorkflowJobs } from '../workflow/workflow-jobs.service';
import { inputBody, registerPayloadEffect } from './payload';

async function withLiveOperator<T>(permission: Permission, work: () => Promise<T>): Promise<T> {
  const actor = currentUser();
  const roles = await withSystemDbScope('command-governance-actor', () =>
    readSnapshot(async (tx) => {
      const user = await tx.query.users.findFirst({
        where: eq(users.id, actor.userId),
        columns: { tenantId: true, status: true },
      });
      if (!user || user.status !== 'enabled' || user.tenantId !== (actor.tenantId ?? null)) return null;
      const tenantId = actor.viewingTenantId ?? user.tenantId;
      if (tenantId !== null) {
        const tenant = await tx.query.tenants.findFirst({ where: eq(tenants.id, tenantId), columns: { status: true } });
        if (!tenant || !isTenantActive(tenant)) return null;
      }
      const access = await getUserEffectiveAccess(actor.userId, tx);
      if (access.superAdmin) return [SUPER_ADMIN_CODE];
      return actor.viewingTenantId == null && access.permissions.includes(permission) ? [] : null;
    }),
  );
  if (!roles) throw new HTTPException(403, { message: '操作者权限已失效，请重新提交' });
  return runWithCurrentUser({ ...actor, roles }, work);
}

export function registerGovernanceCommandEffects(): void {
  registerPayloadEffect('wiki.governance.remind.post', async ({ input }) => {
    const { ids } = wikiGovernanceContract.remind.body.parse(inputBody(input));
    return withLiveOperator('wiki:governance:remind', async () => ({ sent: await remindGovernanceOwners(ids) }));
  });
  registerPayloadEffect('workflows.engine.jobs.batch.skip.post', async ({ input }) => {
    const { ids } = workflowJobBatchIdsSchema.parse(inputBody(input));
    return withLiveOperator('workflow:engine:operate', () => batchSkipWorkflowJobs(ids));
  });
}
