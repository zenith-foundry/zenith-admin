import { OpenAPIHono } from '@hono/zod-openapi';
import { miniprogramQrcodeContract } from '@zenith/shared/miniprogram';
import { defineAutoDurableContractRoute, defineContractRoute } from '../../lib/contract-route';
import { okBody, validationHook } from '../../lib/openapi-schemas';
import { mountCrud } from '../_crud';
import { lazyService } from '../../lib/lazy-service';

const { listMiniprogramQrcodes, getMiniprogramQrcode, getMiniprogramQrcodeImage, deleteMiniprogramQrcode } =
  lazyService(() => import('../../services/miniprogram/miniprogram-qrcode.service'));

const miniprogramQrcodesRouter = new OpenAPIHono({ defaultHook: validationHook });

const createRouteDef = defineAutoDurableContractRoute(miniprogramQrcodeContract.create, {});

const imageRoute = defineContractRoute(miniprogramQrcodeContract.image, {
  handler: async (c) => c.json(okBody(await getMiniprogramQrcodeImage(c.req.valid('param').id)), 200),
});

mountCrud(
  miniprogramQrcodesRouter,
  miniprogramQrcodeContract,
  {
    list: listMiniprogramQrcodes,
    get: getMiniprogramQrcode,
    remove: deleteMiniprogramQrcode,
  },
  { exclude: ['create'] },
  [createRouteDef, imageRoute],
);

export default miniprogramQrcodesRouter;
