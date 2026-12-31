import { wikiGovernanceContract } from '@zenith/shared/wiki';
import { workflowJobBatchIdsSchema } from '@zenith/shared/workflow';
import { HTTPException } from 'hono/http-exception';
import { hasPermission } from '../../lib/context';
import { remindGovernanceOwners } from '../wiki/governance.service';
import { batchSkipWorkflowJobs } from '../workflow/workflow-jobs.service';
import { inputBody, registerPayloadEffect } from './payload';

export function registerGovernanceCommandEffects(): void {
  registerPayloadEffect('wiki.governance.remind.post', async ({ input }) => {
    if (!(await hasPermission('wiki:governance:remind'))) {
      throw new HTTPException(403, { message: '无权提醒文档负责人' });
    }
    const { ids } = wikiGovernanceContract.remind.body.parse(inputBody(input));
    return { sent: await remindGovernanceOwners(ids) };
  });
  registerPayloadEffect('workflows.engine.jobs.batch.skip.post', async ({ input }) => {
    if (!(await hasPermission('workflow:engine:operate'))) {
      throw new HTTPException(403, { message: '无权操作工作流作业' });
    }
    return batchSkipWorkflowJobs(workflowJobBatchIdsSchema.parse(inputBody(input)).ids);
  });
}
