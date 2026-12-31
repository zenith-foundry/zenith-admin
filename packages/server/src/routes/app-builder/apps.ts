/**
 * 应用搭建平台设计态路由：应用 CRUD、草稿保存（乐观锁）、预检、发布与版本列表。
 * 标准操作 list / create 由 mountCrud 按契约派生，其余操作显式 defineContractRoute。
 */
import { OpenAPIHono } from '@hono/zod-openapi';
import { appBuilderContract } from '@zenith/shared/app-builder';
import { defineContractRoute } from '../../lib/contract-route';
import { lazyService } from '../../lib/lazy-service';
import { okBody, validationHook } from '../../lib/openapi-schemas';
import { mountCrud } from '../_crud';

const {
  getAppBuilderApp,
  listAppBuilderApps,
  createAppBuilderApp,
  saveAppBuilderDraft,
  validateAppBuilderDraft,
  publishAppBuilderApp,
  previewAppBuilderRecovery,
  restoreAppBuilderRelease,
  listAppBuilderReleases,
  getAppBuilderRuntime,
  listAppBuilderRuntimeApps,
  activateAppBuilderRelease,
} = lazyService(() => import('../../services/app-builder/app-builder.service'));

const appsRouter = new OpenAPIHono({ defaultHook: validationHook });
const { listAppBuilderWorkflowOptions } = lazyService(
  () => import('../../services/app-builder/app-builder-workflow-definitions'),
);

const extraRoutes = [
  defineContractRoute(appBuilderContract.workflowOptions, {
    handler: async (c) => c.json(okBody(await listAppBuilderWorkflowOptions()), 200),
  }),
  defineContractRoute(appBuilderContract.get, {
    handler: async (c) => c.json(okBody(await getAppBuilderApp(c.req.valid('param').id)), 200),
  }),
  defineContractRoute(appBuilderContract.saveDraft, {
    handler: async (c) =>
      c.json(okBody(await saveAppBuilderDraft(c.req.valid('param').id, c.req.valid('json')), '草稿已保存'), 200),
  }),
  defineContractRoute(appBuilderContract.validate, {
    handler: async (c) =>
      c.json(okBody(await validateAppBuilderDraft(c.req.valid('param').id, c.req.valid('json'))), 200),
  }),
  defineContractRoute(appBuilderContract.publish, {
    handler: async (c) =>
      c.json(okBody(await publishAppBuilderApp(c.req.valid('param').id, c.req.valid('json')), '应用已发布'), 200),
  }),
  defineContractRoute(appBuilderContract.releases, {
    handler: async (c) => c.json(okBody(await listAppBuilderReleases(c.req.valid('param').id)), 200),
  }),
  defineContractRoute(appBuilderContract.previewRecovery, {
    handler: async (c) => {
      const { id, version } = c.req.valid('param');
      return c.json(okBody(await previewAppBuilderRecovery(id, version)), 200);
    },
  }),
  defineContractRoute(appBuilderContract.restoreRelease, {
    handler: async (c) => {
      const { id, version } = c.req.valid('param');
      return c.json(okBody(await restoreAppBuilderRelease(id, version, c.req.valid('json')), '恢复已发布'), 200);
    },
  }),
  defineContractRoute(appBuilderContract.activateRelease, {
    handler: async (c) => {
      const { id, version } = c.req.valid('param');
      return c.json(okBody(await activateAppBuilderRelease(id, version, c.req.valid('json')), '版本已激活'), 200);
    },
  }),
  defineContractRoute(appBuilderContract.runtimeApps, {
    handler: async (c) => c.json(okBody(await listAppBuilderRuntimeApps()), 200),
  }),
  defineContractRoute(appBuilderContract.runtime, {
    handler: async (c) => c.json(okBody(await getAppBuilderRuntime(c.req.valid('param').id)), 200),
  }),
];

mountCrud(
  appsRouter,
  appBuilderContract,
  {
    list: listAppBuilderApps,
    create: createAppBuilderApp,
  },
  { messages: { create: '应用创建成功' } },
  extraRoutes,
);

export default appsRouter;
