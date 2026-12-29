import {
  billingInvoiceContract,
  billingPlanContract,
  billingPublicContract,
  billingSelfContract,
  billingSubscriptionContract,
} from '@zenith/shared/billing';
import { defineRouteDomain } from '../_kit';
import billingPlansRoutes from './billing-plans';
import billingSubscriptionsRoutes from './billing-subscriptions';
import billingInvoicesRoutes from './billing-invoices';
import billingPublicRoutes from './billing-public';
import billingSelfRoutes from './billing-self';

export default defineRouteDomain({
  name: 'billing',
  licensing: { core: '租户计费与订阅是平台商业化与租户自助付费的基础能力' },
  mounts: () => [
    [billingPlanContract.basePath, billingPlansRoutes],
    [billingSubscriptionContract.basePath, billingSubscriptionsRoutes],
    [billingInvoiceContract.basePath, billingInvoicesRoutes],
    [billingPublicContract.basePath, billingPublicRoutes],
    [billingSelfContract.basePath, billingSelfRoutes],
  ],
});
