import { desc, eq } from 'drizzle-orm';
import {
  miniprogramNotifyBindingContract,
  miniprogramNotifyBindingSchema,
  type MiniprogramSubscribeState,
  type UpdateMiniprogramNotifyBindingInput,
} from '@zenith/shared/miniprogram';
import type { QueryOutputOf } from '@zenith/shared/core';
import { miniprogramNotifyBindings } from '../../db/schema';
import { defineCrudService } from '../../lib/crud-service';
import { pickEntity } from '../../lib/entity-map';
import { keywordCondition } from '../../lib/where-helpers';
import { ensureMiniprogramAccountExists } from './miniprogram-account.service';

const notifyBindings = defineCrudService(miniprogramNotifyBindingContract, {
  table: miniprogramNotifyBindings,
  tenant: true,
  notFound: '订阅消息绑定不存在',
  unique: '该通知事件已存在订阅消息绑定',
  map: (row) =>
    pickEntity(miniprogramNotifyBindingSchema, row, {
      miniprogramState: row.miniprogramState as MiniprogramSubscribeState,
    }),
  list: (query) => ({
    where: [
      eq(miniprogramNotifyBindings.accountId, query.accountId),
      keywordCondition(
        query.keyword,
        [miniprogramNotifyBindings.eventKey, miniprogramNotifyBindings.templateId],
        'ilike',
      ),
      query.status ? eq(miniprogramNotifyBindings.status, query.status) : undefined,
    ],
    orderBy: [desc(miniprogramNotifyBindings.id)],
  }),
  create: {
    toRow: async (data) => ({
      ...data,
      page: data.page || null,
      tenantId: (await ensureMiniprogramAccountExists(data.accountId)).tenantId,
    }),
  },
});

export const {
  get: getMiniprogramNotifyBinding,
  create: createMiniprogramNotifyBinding,
  remove: deleteMiniprogramNotifyBinding,
} = notifyBindings;

export async function listMiniprogramNotifyBindings(
  query: QueryOutputOf<typeof miniprogramNotifyBindingContract.list>,
) {
  await ensureMiniprogramAccountExists(query.accountId);
  return notifyBindings.list(query);
}

export function updateMiniprogramNotifyBinding(id: number, data: UpdateMiniprogramNotifyBindingInput) {
  return Object.values(data).some((value) => value !== undefined)
    ? notifyBindings.update(id, data)
    : notifyBindings.get(id);
}
