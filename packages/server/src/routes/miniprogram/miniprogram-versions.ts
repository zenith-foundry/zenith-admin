import { OpenAPIHono } from '@hono/zod-openapi';
import { miniprogramVersionContract } from '@zenith/shared/miniprogram';
import { defineAutoDurableContractRoute } from '../../lib/contract-route';
import { validationHook } from '../../lib/openapi-schemas';
import { mountCrud } from '../_crud';
import { lazyService } from '../../lib/lazy-service';

const { listMiniprogramVersions, getMiniprogramVersion, createMiniprogramVersion, deleteMiniprogramVersion } =
  lazyService(() => import('../../services/miniprogram/miniprogram-version.service'));

const miniprogramVersionsRouter = new OpenAPIHono({ defaultHook: validationHook });

const submitAuditRoute = defineAutoDurableContractRoute(miniprogramVersionContract.submitAudit, {});
const cancelAuditRoute = defineAutoDurableContractRoute(miniprogramVersionContract.cancelAudit, {});
const syncAuditRoute = defineAutoDurableContractRoute(miniprogramVersionContract.syncAudit, {});
const releaseRoute = defineAutoDurableContractRoute(miniprogramVersionContract.release, {});
const grayReleaseRoute = defineAutoDurableContractRoute(miniprogramVersionContract.grayRelease, {});
const revertGrayRoute = defineAutoDurableContractRoute(miniprogramVersionContract.revertGray, {});
const rollbackRoute = defineAutoDurableContractRoute(miniprogramVersionContract.rollback, {});
const syncOnlineRoute = defineAutoDurableContractRoute(miniprogramVersionContract.syncOnline, {});

mountCrud(
  miniprogramVersionsRouter,
  miniprogramVersionContract,
  {
    list: listMiniprogramVersions,
    get: getMiniprogramVersion,
    create: createMiniprogramVersion,
    remove: deleteMiniprogramVersion,
  },
  {},
  [
    submitAuditRoute,
    cancelAuditRoute,
    syncAuditRoute,
    releaseRoute,
    grayReleaseRoute,
    revertGrayRoute,
    rollbackRoute,
    syncOnlineRoute,
  ],
);

export default miniprogramVersionsRouter;
