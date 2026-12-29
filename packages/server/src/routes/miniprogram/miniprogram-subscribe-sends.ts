import { OpenAPIHono } from '@hono/zod-openapi';
import { miniprogramSubscribeSendContract } from '@zenith/shared/miniprogram';
import { defineAutoDurableContractRoute } from '../../lib/contract-route';
import { validationHook } from '../../lib/openapi-schemas';
import { mountCrud } from '../_crud';
import { lazyService } from '../../lib/lazy-service';

const { listMiniprogramSubscribeSends } = lazyService(
  () => import('../../services/miniprogram/miniprogram-subscribe.service'),
);

const miniprogramSubscribeSendsRouter = new OpenAPIHono({ defaultHook: validationHook });

const sendRoute = defineAutoDurableContractRoute(miniprogramSubscribeSendContract.send, {});

mountCrud(
  miniprogramSubscribeSendsRouter,
  miniprogramSubscribeSendContract,
  { list: listMiniprogramSubscribeSends },
  {},
  [sendRoute],
);

export default miniprogramSubscribeSendsRouter;
