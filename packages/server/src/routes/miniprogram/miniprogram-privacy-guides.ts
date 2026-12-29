import { OpenAPIHono } from '@hono/zod-openapi';
import { miniprogramPrivacyGuideContract } from '@zenith/shared/miniprogram';
import { defineContractRoute } from '../../lib/contract-route';
import { okBody, validationHook } from '../../lib/openapi-schemas';
import { mountCrud } from '../_crud';
import { lazyService } from '../../lib/lazy-service';

const {
  listMiniprogramPrivacyGuides,
  getMiniprogramPrivacyGuide,
  createMiniprogramPrivacyGuide,
  updateMiniprogramPrivacyGuide,
  deleteMiniprogramPrivacyGuide,
  publishMiniprogramPrivacyGuide,
} = lazyService(() => import('../../services/miniprogram/miniprogram-privacy.service'));

const miniprogramPrivacyGuidesRouter = new OpenAPIHono({ defaultHook: validationHook });

const publishRoute = defineContractRoute(miniprogramPrivacyGuideContract.publish, {
  handler: async (c) =>
    c.json(okBody(await publishMiniprogramPrivacyGuide(c.req.valid('param').id), '隐私指引已发布'), 200),
});

mountCrud(
  miniprogramPrivacyGuidesRouter,
  miniprogramPrivacyGuideContract,
  {
    list: listMiniprogramPrivacyGuides,
    get: getMiniprogramPrivacyGuide,
    create: createMiniprogramPrivacyGuide,
    update: updateMiniprogramPrivacyGuide,
    remove: deleteMiniprogramPrivacyGuide,
  },
  {},
  [publishRoute],
);

export default miniprogramPrivacyGuidesRouter;
