import { OpenAPIHono } from '@hono/zod-openapi';
import { bodyLimit } from 'hono/body-limit';
import type { Context } from 'hono';
import { miniprogramCallbackContract } from '@zenith/shared/miniprogram';
import { defineContractRoute } from '../../lib/contract-route';
import { validationHook } from '../../lib/openapi-schemas';
import { lazyService } from '../../lib/lazy-service';

const { verifyMiniprogramCallback, receiveMiniprogramCallback } = lazyService(
  () => import('../../services/miniprogram/miniprogram-callback.service'),
);
const router = new OpenAPIHono({ defaultHook: validationHook });

function textReply(c: Context, result: Awaited<ReturnType<typeof receiveMiniprogramCallback>>) {
  switch (result.status) {
    case 200:
      return c.text(result.body, 200);
    case 403:
      return c.text(result.body, 403);
    case 404:
      return c.text(result.body, 404);
    case 500:
      return c.text(result.body, 500);
  }
}

const verifyRoute = defineContractRoute(miniprogramCallbackContract.verify, {
  handler: async (c) => {
    const result = await verifyMiniprogramCallback(c.req.valid('param').accountId, c.req.valid('query'));
    return textReply(c, result);
  },
});

const receiveRoute = defineContractRoute(miniprogramCallbackContract.receive, {
  middleware: [bodyLimit({ maxSize: 64 * 1024, onError: (c) => c.text('', 413) })] as const,
  handler: async (c) => {
    const result = await receiveMiniprogramCallback(
      c.req.valid('param').accountId,
      c.req.valid('query'),
      await c.req.raw.text(),
    );
    return textReply(c, result);
  },
});

router.openapiRoutes([verifyRoute, receiveRoute] as const);
export default router;
