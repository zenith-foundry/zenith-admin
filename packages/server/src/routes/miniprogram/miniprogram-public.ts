import { OpenAPIHono } from '@hono/zod-openapi';
import { miniprogramPublicContract } from '@zenith/shared/miniprogram';
import { defineContractRoute } from '../../lib/contract-route';
import { okBody, validationHook } from '../../lib/openapi-schemas';
import { getClientInfo } from '../../lib/request-helpers';
import { authRateLimit, sensitiveRateLimit } from '../../middleware/rate-limit';
import { memberAuthMiddleware } from '../../middleware/member-auth';
import { lazyService } from '../../lib/lazy-service';

const { loginMiniprogramUser } = lazyService(() => import('../../services/miniprogram/miniprogram-auth.service'));
const { reportMiniprogramConsent } = lazyService(
  () => import('../../services/miniprogram/miniprogram-subscribe.service'),
);
const { getPublishedMiniprogramPrivacy } = lazyService(
  () => import('../../services/miniprogram/miniprogram-privacy.service'),
);

const miniprogramPublicRouter = new OpenAPIHono({ defaultHook: validationHook });

const loginRoute = defineContractRoute(miniprogramPublicContract.login, {
  middleware: [authRateLimit] as const,
  handler: async (c) => {
    const { ip, ua } = getClientInfo(c);
    const { accountId } = c.req.valid('param');
    const result = await loginMiniprogramUser(accountId, c.req.valid('json'), { ip, ua });
    return c.json(okBody(result, '登录成功'), 200);
  },
});

const reportConsentRoute = defineContractRoute(miniprogramPublicContract.reportConsent, {
  middleware: [memberAuthMiddleware, sensitiveRateLimit] as const,
  handler: async (c) => {
    const { accountId } = c.req.valid('param');
    const member = c.get('member');
    const result = await reportMiniprogramConsent(accountId, member, c.req.valid('json'));
    return c.json(okBody(result, '已记录订阅授权'), 200);
  },
});

const privacyRoute = defineContractRoute(miniprogramPublicContract.privacy, {
  middleware: [] as const,
  handler: async (c) => c.json(okBody(await getPublishedMiniprogramPrivacy(c.req.valid('param').accountId)), 200),
});

miniprogramPublicRouter.openapiRoutes([loginRoute, reportConsentRoute, privacyRoute] as const);

export default miniprogramPublicRouter;
