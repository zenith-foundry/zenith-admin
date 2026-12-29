import { OpenAPIHono } from '@hono/zod-openapi';
import { miniprogramKfSessionContract } from '@zenith/shared/miniprogram';
import { defineAutoDurableContractRoute, defineContractRoute } from '../../lib/contract-route';
import { okBody, validationHook } from '../../lib/openapi-schemas';
import { mountCrud } from '../_crud';
import { lazyService } from '../../lib/lazy-service';

const { listMiniprogramKfSessions, getMiniprogramKfSession, listMiniprogramKfMessages, closeMiniprogramKfSession } =
  lazyService(() => import('../../services/miniprogram/miniprogram-kf.service'));

const miniprogramKfSessionsRouter = new OpenAPIHono({ defaultHook: validationHook });

const messagesRoute = defineContractRoute(miniprogramKfSessionContract.messages, {
  handler: async (c) =>
    c.json(okBody(await listMiniprogramKfMessages(c.req.valid('param').id, c.req.valid('query'))), 200),
});

const replyRoute = defineAutoDurableContractRoute(miniprogramKfSessionContract.reply, {});

const closeRoute = defineContractRoute(miniprogramKfSessionContract.close, {
  handler: async (c) => c.json(okBody(await closeMiniprogramKfSession(c.req.valid('param').id), '会话已关闭'), 200),
});

mountCrud(
  miniprogramKfSessionsRouter,
  miniprogramKfSessionContract,
  {
    list: listMiniprogramKfSessions,
    get: getMiniprogramKfSession,
  },
  {},
  [messagesRoute, replyRoute, closeRoute],
);

export default miniprogramKfSessionsRouter;
