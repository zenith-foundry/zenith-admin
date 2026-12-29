import { and, desc, eq, inArray } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { getNotificationTemplatePlaceholders, NOTIFICATION_TEMPLATE_PLACEHOLDER } from '@zenith/shared/messaging';
import {
  miniprogramNotifyBindingContract,
  miniprogramNotifyBindingSchema,
  miniprogramNotifyEvents,
  type CreateMiniprogramNotifyBindingInput,
  type MiniprogramSubscribeState,
  type UpdateMiniprogramNotifyBindingInput,
} from '@zenith/shared/miniprogram';
import type { QueryOutputOf } from '@zenith/shared/core';
import { db } from '../../db';
import { miniprogramNotifyBindings, miniprogramSubscribeTemplates } from '../../db/schema';
import { exactTenantCondition } from '../../lib/tenant';
import { defineCrudService } from '../../lib/crud-service';
import { pickEntity } from '../../lib/entity-map';
import { keywordCondition } from '../../lib/where-helpers';
import { ensureMiniprogramAccountExists } from './miniprogram-account.service';
import { findMiniprogramTemplate } from './miniprogram-subscribe.service';

async function validateNotifyBinding(
  account: { id: number; tenantId: number | null },
  data: Pick<CreateMiniprogramNotifyBindingInput, 'eventKey' | 'templateId' | 'dataMapping' | 'status'>,
) {
  const event = miniprogramNotifyEvents.find(({ key }) => key === data.eventKey);
  if (!event) throw new HTTPException(400, { message: '请选择支持会员小程序订阅消息的通知事件' });
  const template = await findMiniprogramTemplate(account, data.templateId);
  if (!template || (data.status === 'enabled' && template.status !== 'enabled')) {
    throw new HTTPException(400, { message: '请选择该小程序中可用的订阅模板' });
  }
  const fieldKeys = new Set(template.fields.map(({ key }) => key));
  const invalidField = Object.keys(data.dataMapping).find((key) => !fieldKeys.has(key));
  if (invalidField) throw new HTTPException(400, { message: `订阅模板中没有字段 ${invalidField}` });
  const mappings = Object.values(data.dataMapping);
  if (
    mappings.some((value) => {
      const literal = value.replace(NOTIFICATION_TEMPLATE_PLACEHOLDER, '');
      return literal.includes('{{') || literal.includes('}}');
    })
  ) {
    throw new HTTPException(400, { message: '通知变量请使用 {{变量名}} 格式' });
  }
  const invalidVariable = getNotificationTemplatePlaceholders(...mappings).find(
    (key) => !event.variables.includes(key),
  );
  if (invalidVariable) throw new HTTPException(400, { message: `通知事件不提供变量 ${invalidVariable}` });
}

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
    toRow: async (data) => {
      const account = await ensureMiniprogramAccountExists(data.accountId);
      await validateNotifyBinding(account, data);
      return { ...data, page: data.page || null, tenantId: account.tenantId };
    },
  },
  update: {
    before: async (data, row) => {
      const configChanged =
        data.eventKey !== undefined || data.templateId !== undefined || data.dataMapping !== undefined;
      if (!configChanged && data.status !== 'enabled') return;
      const account = await ensureMiniprogramAccountExists(row.accountId);
      await validateNotifyBinding(account, {
        eventKey: data.eventKey ?? row.eventKey,
        templateId: data.templateId ?? row.templateId,
        dataMapping: data.dataMapping ?? row.dataMapping,
        status: data.status ?? row.status,
      });
    },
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
  const account = await ensureMiniprogramAccountExists(query.accountId);
  const result = await notifyBindings.list(query);
  if (!result.list.length) return { ...result, list: [] };
  const templates = await db
    .select({ templateId: miniprogramSubscribeTemplates.templateId, status: miniprogramSubscribeTemplates.status })
    .from(miniprogramSubscribeTemplates)
    .where(
      and(
        eq(miniprogramSubscribeTemplates.accountId, account.id),
        exactTenantCondition(miniprogramSubscribeTemplates.tenantId, account.tenantId),
        inArray(
          miniprogramSubscribeTemplates.templateId,
          result.list.map(({ templateId }) => templateId),
        ),
      ),
    );
  const statuses = new Map(templates.map(({ templateId, status }) => [templateId, status]));
  return {
    ...result,
    list: result.list.map((binding) => ({
      ...binding,
      templateStatus: statuses.get(binding.templateId) ?? ('missing' as const),
    })),
  };
}

export function updateMiniprogramNotifyBinding(id: number, data: UpdateMiniprogramNotifyBindingInput) {
  return Object.values(data).some((value) => value !== undefined)
    ? notifyBindings.update(id, data)
    : notifyBindings.get(id);
}
