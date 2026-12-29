import { and, desc, eq } from 'drizzle-orm';
import { db } from '../../db';
import { miniprogramNotifyBindings } from '../../db/schema';
import type { MiniprogramNotifyBindingRow } from '../../db/schema';
import { requireFirstRow, requireRow } from '../../lib/db-assert';
import { listRows } from '../../lib/list-query';
import { buildWhere, keywordCondition } from '../../lib/where-helpers';
import { tenantScope } from '../../lib/tenant';
import { pickEntity } from '../../lib/entity-map';
import { rethrowPgUniqueViolation } from '../../lib/db-errors';
import type { QueryOutputOf } from '@zenith/shared/core';
import {
  miniprogramNotifyBindingSchema,
  type CreateMiniprogramNotifyBindingInput,
  type MiniprogramSubscribeState,
  type UpdateMiniprogramNotifyBindingInput,
  type miniprogramNotifyBindingContract,
} from '@zenith/shared/miniprogram';
import { ensureMiniprogramAccountExists } from './miniprogram-account.service';

export function mapMiniprogramNotifyBinding(row: MiniprogramNotifyBindingRow) {
  return pickEntity(miniprogramNotifyBindingSchema, row, {
    miniprogramState: row.miniprogramState as MiniprogramSubscribeState,
    dataMapping: row.dataMapping ?? {},
  });
}

export async function ensureMiniprogramNotifyBindingExists(id: number): Promise<MiniprogramNotifyBindingRow> {
  return requireFirstRow(
    db
      .select()
      .from(miniprogramNotifyBindings)
      .where(and(eq(miniprogramNotifyBindings.id, id), tenantScope(miniprogramNotifyBindings)))
      .limit(1),
    '订阅消息绑定不存在',
  );
}

export async function listMiniprogramNotifyBindings(q: QueryOutputOf<typeof miniprogramNotifyBindingContract.list>) {
  await ensureMiniprogramAccountExists(q.accountId);
  const where = buildWhere(
    eq(miniprogramNotifyBindings.accountId, q.accountId),
    tenantScope(miniprogramNotifyBindings),
    keywordCondition(q.keyword, [miniprogramNotifyBindings.eventKey, miniprogramNotifyBindings.templateId], 'ilike'),
    q.status ? eq(miniprogramNotifyBindings.status, q.status) : undefined,
  );
  return listRows({
    page: q.page,
    pageSize: q.pageSize,
    table: miniprogramNotifyBindings,
    where,
    orderBy: [desc(miniprogramNotifyBindings.id)],
    map: mapMiniprogramNotifyBinding,
  });
}

export async function getMiniprogramNotifyBinding(id: number) {
  return mapMiniprogramNotifyBinding(await ensureMiniprogramNotifyBindingExists(id));
}

export async function createMiniprogramNotifyBinding(data: CreateMiniprogramNotifyBindingInput) {
  const account = await ensureMiniprogramAccountExists(data.accountId);
  try {
    const [row] = await db
      .insert(miniprogramNotifyBindings)
      .values({
        accountId: data.accountId,
        eventKey: data.eventKey,
        templateId: data.templateId,
        page: data.page || null,
        miniprogramState: data.miniprogramState,
        dataMapping: data.dataMapping ?? {},
        status: data.status,
        remark: data.remark ?? null,
        tenantId: account.tenantId,
      })
      .returning();
    return mapMiniprogramNotifyBinding(row);
  } catch (err) {
    rethrowPgUniqueViolation(err, '该通知事件已存在订阅消息绑定');
  }
}

export async function updateMiniprogramNotifyBinding(id: number, data: UpdateMiniprogramNotifyBindingInput) {
  const existing = await ensureMiniprogramNotifyBindingExists(id);
  const patch: Partial<typeof miniprogramNotifyBindings.$inferInsert> = {};
  if (data.eventKey !== undefined) patch.eventKey = data.eventKey;
  if (data.templateId !== undefined) patch.templateId = data.templateId;
  if (data.page !== undefined) patch.page = data.page;
  if (data.miniprogramState !== undefined) patch.miniprogramState = data.miniprogramState;
  if (data.dataMapping !== undefined) patch.dataMapping = data.dataMapping;
  if (data.status !== undefined) patch.status = data.status;
  if (data.remark !== undefined) patch.remark = data.remark;
  if (Object.keys(patch).length === 0) return mapMiniprogramNotifyBinding(existing);
  try {
    const [updated] = await db
      .update(miniprogramNotifyBindings)
      .set(patch)
      .where(and(eq(miniprogramNotifyBindings.id, id), tenantScope(miniprogramNotifyBindings)))
      .returning();
    return mapMiniprogramNotifyBinding(requireRow(updated, '订阅消息绑定不存在'));
  } catch (err) {
    rethrowPgUniqueViolation(err, '该通知事件已存在订阅消息绑定');
  }
}

export async function deleteMiniprogramNotifyBinding(id: number) {
  await ensureMiniprogramNotifyBindingExists(id);
  await db.delete(miniprogramNotifyBindings).where(eq(miniprogramNotifyBindings.id, id));
}
