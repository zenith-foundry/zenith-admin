import { OpenAPIHono } from '@hono/zod-openapi';
import { miniprogramTesterContract } from '@zenith/shared/miniprogram';
import { defineAutoDurableContractRoute } from '../../lib/contract-route';
import { validationHook } from '../../lib/openapi-schemas';
import { mountCrud } from '../_crud';
import { lazyService } from '../../lib/lazy-service';

const { listMiniprogramTesters, getMiniprogramTester } = lazyService(
  () => import('../../services/miniprogram/miniprogram-version.service'),
);

const miniprogramTestersRouter = new OpenAPIHono({ defaultHook: validationHook });

const bindRoute = defineAutoDurableContractRoute(miniprogramTesterContract.bind, {});
const unbindRoute = defineAutoDurableContractRoute(miniprogramTesterContract.unbind, {});

mountCrud(
  miniprogramTestersRouter,
  miniprogramTesterContract,
  {
    list: listMiniprogramTesters,
    get: getMiniprogramTester,
  },
  {},
  [bindRoute, unbindRoute],
);

export default miniprogramTestersRouter;
