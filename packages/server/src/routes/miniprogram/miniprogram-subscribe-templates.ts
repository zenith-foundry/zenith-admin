import { OpenAPIHono } from '@hono/zod-openapi';
import { miniprogramSubscribeTemplateContract } from '@zenith/shared/miniprogram';
import { defineAutoDurableContractRoute } from '../../lib/contract-route';
import { validationHook } from '../../lib/openapi-schemas';
import { mountCrud } from '../_crud';
import { lazyService } from '../../lib/lazy-service';

const {
  listMiniprogramSubscribeTemplates,
  getMiniprogramSubscribeTemplate,
  createMiniprogramSubscribeTemplate,
  updateMiniprogramSubscribeTemplate,
  deleteMiniprogramSubscribeTemplate,
} = lazyService(() => import('../../services/miniprogram/miniprogram-subscribe.service'));

const miniprogramSubscribeTemplatesRouter = new OpenAPIHono({ defaultHook: validationHook });

const syncRoute = defineAutoDurableContractRoute(miniprogramSubscribeTemplateContract.sync, {});

mountCrud(
  miniprogramSubscribeTemplatesRouter,
  miniprogramSubscribeTemplateContract,
  {
    list: listMiniprogramSubscribeTemplates,
    get: getMiniprogramSubscribeTemplate,
    create: createMiniprogramSubscribeTemplate,
    update: updateMiniprogramSubscribeTemplate,
    remove: deleteMiniprogramSubscribeTemplate,
  },
  {},
  [syncRoute],
);

export default miniprogramSubscribeTemplatesRouter;
