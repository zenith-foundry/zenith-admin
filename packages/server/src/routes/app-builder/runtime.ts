/**
 * 应用搭建平台运行时路由：业务记录分页 / 详情 / 新增 / 更新 / 动作执行 / 导出投影。
 */
import { OpenAPIHono } from '@hono/zod-openapi';
import { appBuilderContract } from '@zenith/shared/app-builder';
import { defineContractRoute } from '../../lib/contract-route';
import { lazyService } from '../../lib/lazy-service';
import { okBody, validationHook } from '../../lib/openapi-schemas';
import { setAuditAfterData } from '../../middleware/guard';
import { orderRoutes } from '../_crud';

const {
  listAppBuilderRecords,
  getAppBuilderRecord,
  createAppBuilderRecord,
  updateAppBuilderRecord,
  executeAppBuilderAction,
  exportAppBuilderRecords,
} = lazyService(() => import('../../services/app-builder/app-builder-runtime.service'));
const { submitAppBuilderForm } = lazyService(() => import('../../services/app-builder/app-builder-form-runtime'));
const { listAppBuilderRelatedRecords } = lazyService(
  () => import('../../services/app-builder/app-builder-related.service'),
);
const { getAppBuilderWorkbenchData } = lazyService(
  () => import('../../services/app-builder/app-builder-workbench.service'),
);

const runtimeRouter = new OpenAPIHono({ defaultHook: validationHook });

const routes = [
  defineContractRoute(appBuilderContract.workbench, {
    handler: async (c) => {
      const { id } = c.req.valid('param');
      return c.json(okBody(await getAppBuilderWorkbenchData(id, c.req.valid('query').pageKey)), 200);
    },
  }),
  // 静态路径 export 必须先于 records/{recordId} 匹配
  defineContractRoute(appBuilderContract.exportRecords, {
    handler: async (c) => {
      const { id, model } = c.req.valid('param');
      return c.json(okBody(await exportAppBuilderRecords(id, model, c.req.valid('query'))), 200);
    },
  }),
  defineContractRoute(appBuilderContract.listRecords, {
    handler: async (c) => {
      const { id, model } = c.req.valid('param');
      return c.json(okBody(await listAppBuilderRecords(id, model, c.req.valid('query'))), 200);
    },
  }),
  defineContractRoute(appBuilderContract.listRelatedRecords, {
    handler: async (c) => {
      const { id, pageKey, relatedListKey, parentRecordId } = c.req.valid('param');
      return c.json(
        okBody(await listAppBuilderRelatedRecords(id, pageKey, relatedListKey, parentRecordId, c.req.valid('query'))),
        200,
      );
    },
  }),
  defineContractRoute(appBuilderContract.createRecord, {
    handler: async (c) => {
      const { id, model } = c.req.valid('param');
      const record = await createAppBuilderRecord(id, model, c.req.valid('json'));
      setAuditAfterData(c, {
        appId: id,
        model,
        recordId: record.id,
        revision: record.revision,
        valuesRedacted: true,
      });
      return c.json(okBody(record, '记录已创建'), 200);
    },
  }),
  defineContractRoute(appBuilderContract.getRecord, {
    handler: async (c) => {
      const { id, model, recordId } = c.req.valid('param');
      return c.json(okBody(await getAppBuilderRecord(id, model, recordId)), 200);
    },
  }),
  defineContractRoute(appBuilderContract.updateRecord, {
    handler: async (c) => {
      const { id, model, recordId } = c.req.valid('param');
      const record = await updateAppBuilderRecord(id, model, recordId, c.req.valid('json'));
      setAuditAfterData(c, {
        appId: id,
        model,
        recordId,
        revision: record.revision,
        valuesRedacted: true,
      });
      return c.json(okBody(record, '记录已更新'), 200);
    },
  }),
  defineContractRoute(appBuilderContract.submitForm, {
    handler: async (c) => {
      const { id, formKey } = c.req.valid('param');
      const outcome = await submitAppBuilderForm(id, formKey, c.req.valid('json'));
      setAuditAfterData(c, {
        appId: id,
        formKey,
        recordId: outcome.record?.id ?? null,
        recordRevision: outcome.record?.revision ?? null,
        changeId: outcome.change?.id ?? null,
        valuesRedacted: true,
      });
      return c.json(okBody(outcome, outcome.change ? '已提交审批' : '表单已提交'), 200);
    },
  }),
  defineContractRoute(appBuilderContract.executeAction, {
    handler: async (c) => {
      const { id, model, recordId } = c.req.valid('param');
      const outcome = await executeAppBuilderAction(id, model, recordId, c.req.valid('json'));
      setAuditAfterData(c, {
        appId: id,
        model,
        recordId,
        recordRevision: outcome.record?.revision ?? null,
        changeId: outcome.change?.id ?? null,
        changeStatus: outcome.change?.status ?? null,
        valuesRedacted: true,
      });
      return c.json(okBody(outcome, outcome.change ? '已提交审批' : '动作已执行'), 200);
    },
  }),
];

runtimeRouter.openapiRoutes(orderRoutes(routes));

export default runtimeRouter;
