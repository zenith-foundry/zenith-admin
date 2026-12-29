import { OpenAPIHono } from '@hono/zod-openapi';
import { miniprogramStatsContract } from '@zenith/shared/miniprogram';
import { defineAutoDurableContractRoute, defineContractRoute } from '../../lib/contract-route';
import { okBody, validationHook } from '../../lib/openapi-schemas';
import { lazyService } from '../../lib/lazy-service';

const { getLatestMiniprogramStats } = lazyService(() => import('../../services/miniprogram/miniprogram-stats.service'));

const miniprogramStatsRouter = new OpenAPIHono({ defaultHook: validationHook });

const latestRoute = defineContractRoute(miniprogramStatsContract.latest, {
  handler: async (c) => c.json(okBody(await getLatestMiniprogramStats(c.req.valid('query').accountId)), 200),
});

const syncRoute = defineAutoDurableContractRoute(miniprogramStatsContract.sync, {});

miniprogramStatsRouter.openapiRoutes([latestRoute, syncRoute] as const);

export default miniprogramStatsRouter;
