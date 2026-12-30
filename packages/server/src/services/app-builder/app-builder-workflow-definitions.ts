import {
  APP_BUILDER_WORKFLOW_VIEW,
  type AppBuilderDefinition,
  type AppBuilderDefinitionIssue,
} from '@zenith/shared/app-builder';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { db } from '../../db';
import { workflowDefinitions } from '../../db/schema';
import type { DbExecutor } from '../../db/types';
import { currentUser } from '../../lib/context';
import { exactTenantCondition, getEffectiveTenantId } from '../../lib/tenant';

function publishedExternalWorkflows(tenantId: number | null) {
  return and(
    exactTenantCondition(workflowDefinitions.tenantId, tenantId),
    eq(workflowDefinitions.status, 'published'),
    eq(workflowDefinitions.formType, 'external'),
    sql`${workflowDefinitions.customForm}->>'viewComponent' = ${APP_BUILDER_WORKFLOW_VIEW}`,
  );
}

export async function listAppBuilderWorkflowOptions() {
  return db
    .select({ id: workflowDefinitions.id, name: workflowDefinitions.name })
    .from(workflowDefinitions)
    .where(publishedExternalWorkflows(getEffectiveTenantId(currentUser())))
    .orderBy(asc(workflowDefinitions.name), asc(workflowDefinitions.id));
}

export async function assertAppBuilderWorkflowBinding(executor: DbExecutor, id: number, tenantId: number | null) {
  const [def] = await executor
    .select({ id: workflowDefinitions.id })
    .from(workflowDefinitions)
    .where(and(publishedExternalWorkflows(tenantId), eq(workflowDefinitions.id, id)))
    .for('share');
  if (!def) throw new HTTPException(409, { message: '绑定的工作流未发布、已停用或不属于当前租户' });
}

export async function appBuilderWorkflowBindingIssues(
  executor: DbExecutor,
  definition: AppBuilderDefinition,
  tenantId: number | null,
): Promise<AppBuilderDefinitionIssue[]> {
  const bindings = definition.models.flatMap((model, modelIndex) =>
    model.actions.flatMap((action, actionIndex) =>
      action.workflowDefinitionId === undefined
        ? []
        : [
            {
              id: action.workflowDefinitionId,
              path: `models[${modelIndex}].actions[${actionIndex}].workflowDefinitionId`,
            },
          ],
    ),
  );
  if (!bindings.length) return [];
  const rows = await executor
    .select({ id: workflowDefinitions.id })
    .from(workflowDefinitions)
    .where(
      and(
        publishedExternalWorkflows(tenantId),
        inArray(workflowDefinitions.id, [...new Set(bindings.map(({ id }) => id))]),
      ),
    );
  const available = new Set(rows.map(({ id }) => id));
  return bindings
    .filter(({ id }) => !available.has(id))
    .map(({ path }) => ({
      path,
      code: 'workflow_not_available',
      message: `请选择当前租户下已发布且查看组件为 ${APP_BUILDER_WORKFLOW_VIEW} 的外部业务工作流`,
    }));
}
