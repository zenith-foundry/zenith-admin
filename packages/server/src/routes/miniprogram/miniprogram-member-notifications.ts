import { OpenAPIHono } from '@hono/zod-openapi';
import { miniprogramMemberNotificationContract } from '@zenith/shared/miniprogram';
import { defineContractRoute } from '../../lib/contract-route';
import { okBody, validationHook } from '../../lib/openapi-schemas';
import { lazyService } from '../../lib/lazy-service';
import { memberAuthMiddleware } from '../../middleware/member-auth';

const { getMyNotificationMatrix, saveMyNotificationPreferences } = lazyService(
  () => import('../../services/messaging/notification-preferences.service'),
);
const router = new OpenAPIHono({ defaultHook: validationHook });

const matrix = defineContractRoute(miniprogramMemberNotificationContract.matrix, {
  middleware: [memberAuthMiddleware] as const,
  handler: async (c) => {
    const { memberId, tenantId } = c.get('member');
    return c.json(
      okBody(await getMyNotificationMatrix({ type: 'member', id: memberId, tenantId }, 'miniprogram')),
      200,
    );
  },
});

const save = defineContractRoute(miniprogramMemberNotificationContract.save, {
  middleware: [memberAuthMiddleware] as const,
  handler: async (c) => {
    const { memberId, tenantId } = c.get('member');
    await saveMyNotificationPreferences(c.req.valid('json'), { type: 'member', id: memberId, tenantId });
    return c.json(okBody(null, '已保存'), 200);
  },
});

router.openapiRoutes([matrix, save] as const);
export default router;
