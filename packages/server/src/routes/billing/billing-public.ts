import { OpenAPIHono } from '@hono/zod-openapi';
import { billingPublicContract } from '@zenith/shared/billing';
import { defineContractRoute } from '../../lib/contract-route';
import { okBody, validationHook } from '../../lib/openapi-schemas';
import { lazyService } from '../../lib/lazy-service';

const { listPublicPlans } = lazyService(() => import('../../services/billing/plan.service'));

const router = new OpenAPIHono({ defaultHook: validationHook });

const plansRoute = defineContractRoute(billingPublicContract.plans, {
  handler: async (c) => c.json(okBody(await listPublicPlans()), 200),
});

router.openapiRoutes([plansRoute] as const);

export default router;
