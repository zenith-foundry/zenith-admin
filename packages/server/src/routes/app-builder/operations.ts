import { OpenAPIHono } from '@hono/zod-openapi';
import { appBuilderContract } from '@zenith/shared/app-builder';
import { defineContractRoute } from '../../lib/contract-route';
import { lazyService } from '../../lib/lazy-service';
import { okBody, validationHook } from '../../lib/openapi-schemas';
import { setAuditAfterData } from '../../middleware/guard';

const {
  exportAppBuilderPackage,
  importAppBuilderPackage,
  previewAppBuilderPackageUpgrade,
  stageAppBuilderPackageUpgrade,
} = lazyService(() => import('../../services/app-builder/app-builder-packages.service'));
const { listAppBuilderRoleOptions } = lazyService(() => import('../../services/app-builder/app-builder-role-bindings'));
const { listAppBuilderAudit } = lazyService(() => import('../../services/app-builder/app-builder-audit'));
const { listAppBuilderChanges, decideAppBuilderChange, getAppBuilderWorkflowChange } = lazyService(
  () => import('../../services/app-builder/app-builder-changes.service'),
);

const appBuilderOperations = new OpenAPIHono({ defaultHook: validationHook });

const importPackageRoute = defineContractRoute(appBuilderContract.importPackage, {
  handler: async (c) => c.json(okBody(await importAppBuilderPackage(c.req.valid('json')), '应用包已导入'), 200),
});

const exportPackageRoute = defineContractRoute(appBuilderContract.exportPackage, {
  handler: async (c) => c.json(okBody(await exportAppBuilderPackage(c.req.valid('param').id)), 200),
});

const previewPackageUpgradeRoute = defineContractRoute(appBuilderContract.previewPackageUpgrade, {
  handler: async (c) =>
    c.json(okBody(await previewAppBuilderPackageUpgrade(c.req.valid('param').id, c.req.valid('json'))), 200),
});

const stagePackageUpgradeRoute = defineContractRoute(appBuilderContract.stagePackageUpgrade, {
  handler: async (c) => {
    const { id } = c.req.valid('param');
    const input = c.req.valid('json');
    const app = await stageAppBuilderPackageUpgrade(id, input);
    setAuditAfterData(c, {
      appId: id,
      revision: app.revision,
      sourceKey: input.package.key,
      sourceVersion: input.package.release?.version,
    });
    return c.json(okBody(app, '升级草稿已保存'), 200);
  },
});

const roleOptionsRoute = defineContractRoute(appBuilderContract.roleOptions, {
  handler: async (c) => c.json(okBody(await listAppBuilderRoleOptions()), 200),
});

const auditRoute = defineContractRoute(appBuilderContract.audit, {
  handler: async (c) => {
    const { id } = c.req.valid('param');
    const { page, pageSize } = c.req.valid('query');
    return c.json(okBody(await listAppBuilderAudit(id, page, pageSize)), 200);
  },
});

const changesRoute = defineContractRoute(appBuilderContract.listChanges, {
  handler: async (c) => {
    const { id } = c.req.valid('param');
    const { page, pageSize } = c.req.valid('query');
    return c.json(okBody(await listAppBuilderChanges(id, page, pageSize)), 200);
  },
});

const workflowChangeRoute = defineContractRoute(appBuilderContract.workflowChange, {
  handler: async (c) => {
    const { changeId, instanceId } = c.req.valid('param');
    return c.json(okBody(await getAppBuilderWorkflowChange(changeId, instanceId)), 200);
  },
});

const decideRoute = defineContractRoute(appBuilderContract.decideChange, {
  handler: async (c) => {
    const { id, changeId } = c.req.valid('param');
    const result = await decideAppBuilderChange(id, changeId, c.req.valid('json'));
    setAuditAfterData(c, {
      appId: id,
      changeId,
      model: result.change.model,
      recordId: result.change.recordId,
      status: result.change.status,
      recordRevision: result.record?.revision ?? null,
      valuesRedacted: true,
    });
    return c.json(okBody(result), 200);
  },
});

appBuilderOperations.openapiRoutes([
  importPackageRoute,
  exportPackageRoute,
  previewPackageUpgradeRoute,
  stagePackageUpgradeRoute,
  roleOptionsRoute,
  auditRoute,
  changesRoute,
  workflowChangeRoute,
  decideRoute,
] as const);

export default appBuilderOperations;
