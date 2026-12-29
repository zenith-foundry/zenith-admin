import { OpenAPIHono } from '@hono/zod-openapi';
import { billingSelfContract } from '@zenith/shared/billing';
import { defineContractRoute } from '../../lib/contract-route';
import { okBody, validationHook } from '../../lib/openapi-schemas';
import { lazyService } from '../../lib/lazy-service';

const { getSelfOverview, previewPlanChange, changePlan, cancelMySubscription, resumeMySubscription } = lazyService(
  () => import('../../services/billing/subscription.service'),
);
const { listSelfInvoices, getSelfInvoiceDetail, payInvoice } = lazyService(
  () => import('../../services/billing/invoice.service'),
);

const router = new OpenAPIHono({ defaultHook: validationHook });

const overviewRoute = defineContractRoute(billingSelfContract.overview, {
  handler: async (c) => c.json(okBody(await getSelfOverview()), 200),
});

const changePreviewRoute = defineContractRoute(billingSelfContract.changePreview, {
  handler: async (c) => c.json(okBody(await previewPlanChange(c.req.valid('query'))), 200),
});

const changePlanRoute = defineContractRoute(billingSelfContract.changePlan, {
  handler: async (c) => {
    const result = await changePlan(c.req.valid('json'));
    return c.json(okBody(result, result.invoice ? '已生成补差账单，请完成支付' : '套餐变更成功'), 200);
  },
});

const cancelRoute = defineContractRoute(billingSelfContract.cancel, {
  handler: async (c) => c.json(okBody(await cancelMySubscription(c.req.valid('json').reason), '已设置到期不续费'), 200),
});

const resumeRoute = defineContractRoute(billingSelfContract.resume, {
  handler: async (c) => c.json(okBody(await resumeMySubscription(), '已恢复自动续费'), 200),
});

const invoicesRoute = defineContractRoute(billingSelfContract.invoices, {
  handler: async (c) => c.json(okBody(await listSelfInvoices(c.req.valid('query'))), 200),
});

const invoiceDetailRoute = defineContractRoute(billingSelfContract.invoiceDetail, {
  handler: async (c) => c.json(okBody(await getSelfInvoiceDetail(c.req.valid('param').id)), 200),
});

const payInvoiceRoute = defineContractRoute(billingSelfContract.payInvoice, {
  handler: async (c) => {
    const { id } = c.req.valid('param');
    const { payMethod } = c.req.valid('json');
    return c.json(okBody(await payInvoice(id, payMethod), '支付单已创建'), 200);
  },
});

router.openapiRoutes([
  overviewRoute,
  changePreviewRoute,
  changePlanRoute,
  cancelRoute,
  resumeRoute,
  invoicesRoute,
  invoiceDetailRoute,
  payInvoiceRoute,
] as const);

export default router;
