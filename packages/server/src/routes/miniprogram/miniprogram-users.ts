import { OpenAPIHono } from '@hono/zod-openapi';
import { miniprogramUserContract } from '@zenith/shared/miniprogram';
import { defineContractRoute } from '../../lib/contract-route';
import { okBody, validationHook } from '../../lib/openapi-schemas';
import { setAuditBeforeData } from '../../middleware/guard';
import { mountCrud } from '../_crud';
import { lazyService } from '../../lib/lazy-service';

const { listMiniprogramUsers, getMiniprogramUser, updateMiniprogramUser, bindMiniprogramUserMember } = lazyService(
  () => import('../../services/miniprogram/miniprogram-user.service'),
);

const miniprogramUsersRouter = new OpenAPIHono({ defaultHook: validationHook });

const bindMemberRoute = defineContractRoute(miniprogramUserContract.bindMember, {
  handler: async (c) => {
    const { id } = c.req.valid('param');
    setAuditBeforeData(c, await getMiniprogramUser(id));
    const user = await bindMiniprogramUserMember(id, c.req.valid('json'));
    return c.json(okBody(user, '绑定成功'), 200);
  },
});

mountCrud(
  miniprogramUsersRouter,
  miniprogramUserContract,
  {
    list: listMiniprogramUsers,
    get: getMiniprogramUser,
    update: updateMiniprogramUser,
  },
  {},
  [bindMemberRoute],
);

export default miniprogramUsersRouter;
