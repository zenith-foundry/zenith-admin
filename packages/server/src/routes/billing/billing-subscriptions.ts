import { OpenAPIHono } from '@hono/zod-openapi';
import { billingSubscriptionContract } from '@zenith/shared/billing';
import { defineContractRoute } from '../../lib/contract-route';
import { okBody, validationHook } from '../../lib/openapi-schemas';
import { mountCrud } from '../_crud';
import { lazyService } from '../../lib/lazy-service';

const {
  listSubscriptions,
  getSubscriptionEntity,
  createSubscription,
  extendSubscription,
  cancelSubscription,
  reactivateSubscription,
  setSubscriptionStatus,
} = lazyService(() => import('../../services/billing/subscription.service'));

const router = new OpenAPIHono({ defaultHook: validationHook });

const extendRoute = defineContractRoute(billingSubscriptionContract.extend, {
  handler: async (c) => {
    const { id } = c.req.valid('param');
    return c.json(okBody(await extendSubscription(id, c.req.valid('json').days), '订阅已延长'), 200);
  },
});

const cancelRoute = defineContractRoute(billingSubscriptionContract.cancel, {
  handler: async (c) => {
    const { id } = c.req.valid('param');
    return c.json(okBody(await cancelSubscription(id, c.req.valid('json')), '订阅状态已更新'), 200);
  },
});

const reactivateRoute = defineContractRoute(billingSubscriptionContract.reactivate, {
  handler: async (c) => c.json(okBody(await reactivateSubscription(c.req.valid('param').id), '订阅已恢复'), 200),
});

const setStatusRoute = defineContractRoute(billingSubscriptionContract.setStatus, {
  handler: async (c) => {
    const { id } = c.req.valid('param');
    const { status } = c.req.valid('json');
    return c.json(
      okBody(await setSubscriptionStatus(id, status), status === 'suspended' ? '订阅已停服' : '订阅已恢复'),
      200,
    );
  },
});

mountCrud(
  router,
  billingSubscriptionContract,
  {
    list: listSubscriptions,
    get: getSubscriptionEntity,
    create: createSubscription,
  },
  { exclude: ['update', 'remove', 'removeBatch'] },
  [extendRoute, cancelRoute, reactivateRoute, setStatusRoute],
);

export default router;
