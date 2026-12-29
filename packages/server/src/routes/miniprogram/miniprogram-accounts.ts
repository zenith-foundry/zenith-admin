import { OpenAPIHono } from '@hono/zod-openapi';
import { miniprogramAccountContract } from '@zenith/shared/miniprogram';
import { defineAutoDurableContractRoute, defineContractRoute } from '../../lib/contract-route';
import { okBody, validationHook } from '../../lib/openapi-schemas';
import { setAuditAfterData, setAuditBeforeData } from '../../middleware/guard';
import { mountCrud } from '../_crud';
import { lazyService } from '../../lib/lazy-service';

const {
  listMiniprogramAccountOptions,
  listMiniprogramAccounts,
  getMiniprogramAccount,
  createMiniprogramAccount,
  updateMiniprogramAccount,
  deleteMiniprogramAccount,
  setMiniprogramAccountDefault,
  getMiniprogramAccountBeforeAudit,
  getMiniprogramAccountDefaultAudit,
  getMiniprogramServerConfig,
  getMiniprogramPaymentBinding,
} = lazyService(() => import('../../services/miniprogram/miniprogram-account.service'));

const miniprogramAccountsRouter = new OpenAPIHono({ defaultHook: validationHook });

const optionsRoute = defineContractRoute(miniprogramAccountContract.all, {
  handler: async (c) => c.json(okBody(await listMiniprogramAccountOptions()), 200),
});

const setDefaultRoute = defineContractRoute(miniprogramAccountContract.setDefault, {
  handler: async (c) => {
    const { id } = c.req.valid('param');
    const before = await getMiniprogramAccountDefaultAudit(id);
    setAuditBeforeData(c, before);
    const updated = await setMiniprogramAccountDefault(id);
    setAuditAfterData(c, await getMiniprogramAccountDefaultAudit(id));
    return c.json(
      okBody({ ...updated, affectedAccountIds: before.accounts.map((account) => account.id) }, '操作成功'),
      200,
    );
  },
});

const testConnectionRoute = defineAutoDurableContractRoute(miniprogramAccountContract.testConnection, {
  prepare: async (c) => {
    setAuditBeforeData(c, await getMiniprogramAccountBeforeAudit(c.req.valid('param').id));
  },
});

const serverConfigRoute = defineContractRoute(miniprogramAccountContract.serverConfig, {
  handler: async (c) => c.json(okBody(await getMiniprogramServerConfig(c.req.valid('param').id)), 200),
});

const paymentBindingRoute = defineContractRoute(miniprogramAccountContract.paymentBinding, {
  handler: async (c) => c.json(okBody(await getMiniprogramPaymentBinding(c.req.valid('param').id)), 200),
});

mountCrud(
  miniprogramAccountsRouter,
  miniprogramAccountContract,
  {
    list: listMiniprogramAccounts,
    get: getMiniprogramAccount,
    create: createMiniprogramAccount,
    update: updateMiniprogramAccount,
    remove: deleteMiniprogramAccount,
  },
  {},
  [optionsRoute, setDefaultRoute, testConnectionRoute, serverConfigRoute, paymentBindingRoute],
);

export default miniprogramAccountsRouter;
