import { OpenAPIHono } from '@hono/zod-openapi';
import { miniprogramContentCheckContract } from '@zenith/shared/miniprogram';
import { defineAutoDurableContractRoute } from '../../lib/contract-route';
import { validationHook } from '../../lib/openapi-schemas';
import { mountCrud } from '../_crud';
import { lazyService } from '../../lib/lazy-service';

const { listMiniprogramContentChecks, getMiniprogramContentCheck } = lazyService(
  () => import('../../services/miniprogram/miniprogram-content.service'),
);

const miniprogramContentChecksRouter = new OpenAPIHono({ defaultHook: validationHook });

const textCheckRoute = defineAutoDurableContractRoute(miniprogramContentCheckContract.textCheck, {});
const mediaCheckRoute = defineAutoDurableContractRoute(miniprogramContentCheckContract.mediaCheck, {});

mountCrud(
  miniprogramContentChecksRouter,
  miniprogramContentCheckContract,
  {
    list: listMiniprogramContentChecks,
    get: getMiniprogramContentCheck,
  },
  {},
  [textCheckRoute, mediaCheckRoute],
);

export default miniprogramContentChecksRouter;
