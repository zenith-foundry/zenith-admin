import { OpenAPIHono } from '@hono/zod-openapi';
import { billingInvoiceContract } from '@zenith/shared/billing';
import { defineContractRoute } from '../../lib/contract-route';
import { okBody, validationHook } from '../../lib/openapi-schemas';
import { mountCrud } from '../_crud';
import { lazyService } from '../../lib/lazy-service';

const { listInvoices, getInvoiceDetail, markInvoiceOfflinePaid, voidInvoice } = lazyService(
  () => import('../../services/billing/invoice.service'),
);

const router = new OpenAPIHono({ defaultHook: validationHook });

const markOfflinePaidRoute = defineContractRoute(billingInvoiceContract.markOfflinePaid, {
  handler: async (c) => {
    const { id } = c.req.valid('param');
    const { remark } = c.req.valid('json');
    return c.json(okBody(await markInvoiceOfflinePaid(id, remark), '已标记为线下收款'), 200);
  },
});

const voidRoute = defineContractRoute(billingInvoiceContract.void, {
  handler: async (c) => {
    const { id } = c.req.valid('param');
    const { reason } = c.req.valid('json');
    return c.json(okBody(await voidInvoice(id, reason), '账单已作废'), 200);
  },
});

mountCrud(
  router,
  billingInvoiceContract,
  {
    list: listInvoices,
    get: getInvoiceDetail,
  },
  { exclude: ['create', 'update', 'remove', 'removeBatch'] },
  [markOfflinePaidRoute, voidRoute],
);

export default router;
