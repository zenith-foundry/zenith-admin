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
    const groups = await getMyNotificationMatrix({ type: 'member', id: memberId, tenantId }, 'miniprogram');
    const preferences = groups.flatMap(({ events }) =>
      events.flatMap((event) =>
        event.channels.map(({ enabled, locked }) => ({ eventKey: event.key, label: event.label, enabled, locked })),
      ),
    );
    return c.json(okBody(preferences), 200);
  },
});

const save = defineContractRoute(miniprogramMemberNotificationContract.save, {
  middleware: [memberAuthMiddleware] as const,
  handler: async (c) => {
    const { memberId, tenantId } = c.get('member');
    const items = c.req.valid('json').items.map((item) => ({ ...item, channel: 'miniprogram' as const }));
    await saveMyNotificationPreferences({ items }, { type: 'member', id: memberId, tenantId });
    return c.json(okBody(null, '已保存'), 200);
  },
});

router.openapiRoutes([matrix, save] as const);
export default router;
