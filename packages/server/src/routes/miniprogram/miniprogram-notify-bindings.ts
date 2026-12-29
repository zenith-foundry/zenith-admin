import { OpenAPIHono } from '@hono/zod-openapi';
import { miniprogramNotifyBindingContract } from '@zenith/shared/miniprogram';
import { validationHook } from '../../lib/openapi-schemas';
import { mountCrud } from '../_crud';
import { lazyService } from '../../lib/lazy-service';

const {
  listMiniprogramNotifyBindings,
  getMiniprogramNotifyBinding,
  createMiniprogramNotifyBinding,
  updateMiniprogramNotifyBinding,
  deleteMiniprogramNotifyBinding,
} = lazyService(() => import('../../services/miniprogram/miniprogram-notify.service'));

const miniprogramNotifyBindingsRouter = new OpenAPIHono({ defaultHook: validationHook });

mountCrud(
  miniprogramNotifyBindingsRouter,
  miniprogramNotifyBindingContract,
  {
    list: listMiniprogramNotifyBindings,
    get: getMiniprogramNotifyBinding,
    create: createMiniprogramNotifyBinding,
    update: updateMiniprogramNotifyBinding,
    remove: deleteMiniprogramNotifyBinding,
  },
  {},
);

export default miniprogramNotifyBindingsRouter;
