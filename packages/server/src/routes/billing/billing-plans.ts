import { OpenAPIHono } from '@hono/zod-openapi';
import { billingPlanContract } from '@zenith/shared/billing';
import { defineContractRoute } from '../../lib/contract-route';
import { okBody, validationHook } from '../../lib/openapi-schemas';
import { mountCrud } from '../_crud';
import { lazyService } from '../../lib/lazy-service';

const { listPlans, getPlan, createPlan, updatePlan, publishPlanVersion, deletePlan } = lazyService(
  () => import('../../services/billing/plan.service'),
);

const router = new OpenAPIHono({ defaultHook: validationHook });

const publishVersionRoute = defineContractRoute(billingPlanContract.publishVersion, {
  handler: async (c) => {
    const { id } = c.req.valid('param');
    return c.json(okBody(await publishPlanVersion(id, c.req.valid('json')), '套餐版本已发布'), 200);
  },
});

mountCrud(
  router,
  billingPlanContract,
  {
    list: listPlans,
    get: getPlan,
    create: createPlan,
    update: updatePlan,
    remove: deletePlan,
  },
  {},
  [publishVersionRoute],
);

export default router;
