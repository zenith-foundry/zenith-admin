import { listOrderBy } from '../../lib/list-order';
import { HTTPException } from 'hono/http-exception';
import { and, desc, eq, getTableColumns } from 'drizzle-orm';
import { db } from '../../db';
import { miniprogramPrivacyGuides } from '../../db/schema';
import type { MiniprogramPrivacyGuideRow } from '../../db/schema';
import { requireFirstRow, requireRow } from '../../lib/db-assert';
import { buildListResult } from '../../lib/list-query';
import { buildWhere, keywordCondition, withPagination } from '../../lib/where-helpers';
import { exactTenantCondition, tenantScope } from '../../lib/tenant';
import { formatDateTime } from '../../lib/datetime';
import { pickEntity } from '../../lib/entity-map';
import { rethrowPgUniqueViolation } from '../../lib/db-errors';
import type { QueryOutputOf } from '@zenith/shared/core';
import {
  miniprogramPrivacyGuideSchema,
  miniprogramPrivacyGuideListItemSchema,
  type CreateMiniprogramPrivacyGuideInput,
  type MiniprogramPublicPrivacy,
  type UpdateMiniprogramPrivacyGuideInput,
  type miniprogramPrivacyGuideContract,
} from '@zenith/shared/miniprogram';
import { ensureMiniprogramAccountExists, getMiniprogramAccountForPublic } from './miniprogram-account.service';

export function mapMiniprogramPrivacyGuide(row: MiniprogramPrivacyGuideRow) {
  return pickEntity(miniprogramPrivacyGuideSchema, row, { collectedItems: row.collectedItems ?? [] });
}

export async function ensureMiniprogramPrivacyGuideExists(id: number): Promise<MiniprogramPrivacyGuideRow> {
  return requireFirstRow(
    db
      .select()
      .from(miniprogramPrivacyGuides)
      .where(and(eq(miniprogramPrivacyGuides.id, id), tenantScope(miniprogramPrivacyGuides)))
      .limit(1),
    '隐私指引版本不存在',
  );
}

export async function listMiniprogramPrivacyGuides(q: QueryOutputOf<typeof miniprogramPrivacyGuideContract.list>) {
  await ensureMiniprogramAccountExists(q.accountId);
  const where = buildWhere(
    eq(miniprogramPrivacyGuides.accountId, q.accountId),
    tenantScope(miniprogramPrivacyGuides),
    keywordCondition(q.keyword, [miniprogramPrivacyGuides.title, miniprogramPrivacyGuides.content], 'ilike'),
    q.published !== undefined ? eq(miniprogramPrivacyGuides.published, q.published) : undefined,
  );
  return buildListResult({
    page: q.page,
    pageSize: q.pageSize,
    count: () => db.$count(miniprogramPrivacyGuides, where),
    rows: () => {
      const { content: _content, ...columns } = getTableColumns(miniprogramPrivacyGuides);
      const order = listOrderBy(q.sortBy ? miniprogramPrivacyGuides[q.sortBy] : undefined, q.sortOrder, [
        desc(miniprogramPrivacyGuides.version),
        desc(miniprogramPrivacyGuides.id),
      ]);
      return withPagination(
        db
          .select(columns)
          .from(miniprogramPrivacyGuides)
          .where(where)
          .orderBy(...order)
          .$dynamic(),
        q.page,
        q.pageSize,
      );
    },
    map: (row) => pickEntity(miniprogramPrivacyGuideListItemSchema, row),
  });
}

export async function getMiniprogramPrivacyGuide(id: number) {
  return mapMiniprogramPrivacyGuide(await ensureMiniprogramPrivacyGuideExists(id));
}

export async function createMiniprogramPrivacyGuide(data: CreateMiniprogramPrivacyGuideInput) {
  const account = await ensureMiniprogramAccountExists(data.accountId);
  const [latest] = await db
    .select({ version: miniprogramPrivacyGuides.version })
    .from(miniprogramPrivacyGuides)
    .where(and(eq(miniprogramPrivacyGuides.accountId, data.accountId), tenantScope(miniprogramPrivacyGuides)))
    .orderBy(desc(miniprogramPrivacyGuides.version))
    .limit(1);
  const version = (latest?.version ?? 0) + 1;
  try {
    const [row] = await db
      .insert(miniprogramPrivacyGuides)
      .values({
        accountId: data.accountId,
        version,
        title: data.title,
        content: data.content,
        collectedItems: data.collectedItems ?? [],
        contactInfo: data.contactInfo ?? null,
        published: false,
        tenantId: account.tenantId,
      })
      .returning();
    return mapMiniprogramPrivacyGuide(row);
  } catch (err) {
    rethrowPgUniqueViolation(err, '隐私指引版本冲突，请重试');
  }
}

export async function updateMiniprogramPrivacyGuide(id: number, data: UpdateMiniprogramPrivacyGuideInput) {
  const existing = await ensureMiniprogramPrivacyGuideExists(id);
  if (existing.published) throw new HTTPException(400, { message: '已发布的隐私指引不可编辑，请新建版本' });
  const patch: Partial<typeof miniprogramPrivacyGuides.$inferInsert> = {};
  if (data.title !== undefined) patch.title = data.title;
  if (data.content !== undefined) patch.content = data.content;
  if (data.collectedItems !== undefined) patch.collectedItems = data.collectedItems;
  if (data.contactInfo !== undefined) patch.contactInfo = data.contactInfo;
  if (Object.keys(patch).length === 0) return mapMiniprogramPrivacyGuide(existing);
  const [updated] = await db
    .update(miniprogramPrivacyGuides)
    .set(patch)
    .where(and(eq(miniprogramPrivacyGuides.id, id), tenantScope(miniprogramPrivacyGuides)))
    .returning();
  return mapMiniprogramPrivacyGuide(requireRow(updated, '隐私指引版本不存在'));
}

export async function publishMiniprogramPrivacyGuide(id: number) {
  const target = await ensureMiniprogramPrivacyGuideExists(id);
  const row = await db.transaction(async (tx) => {
    await tx
      .update(miniprogramPrivacyGuides)
      .set({ published: false })
      .where(
        and(
          eq(miniprogramPrivacyGuides.accountId, target.accountId),
          eq(miniprogramPrivacyGuides.published, true),
          exactTenantCondition(miniprogramPrivacyGuides.tenantId, target.tenantId),
        ),
      );
    const [updated] = await tx
      .update(miniprogramPrivacyGuides)
      .set({ published: true, publishedAt: new Date() })
      .where(eq(miniprogramPrivacyGuides.id, id))
      .returning();
    return requireRow(updated, '隐私指引版本不存在');
  });
  return mapMiniprogramPrivacyGuide(row);
}

export async function deleteMiniprogramPrivacyGuide(id: number) {
  const row = await ensureMiniprogramPrivacyGuideExists(id);
  if (row.published) throw new HTTPException(400, { message: '已发布的隐私指引不可删除，请先发布其他版本' });
  await db.delete(miniprogramPrivacyGuides).where(eq(miniprogramPrivacyGuides.id, id));
}

/** 公开接口：返回当前已发布隐私指引（无登录上下文，按账号定位） */
export async function getPublishedMiniprogramPrivacy(accountId: number): Promise<MiniprogramPublicPrivacy> {
  const account = await getMiniprogramAccountForPublic(accountId);
  if (!account) throw new HTTPException(404, { message: '小程序账号不存在' });
  const [row] = await db
    .select()
    .from(miniprogramPrivacyGuides)
    .where(
      and(
        eq(miniprogramPrivacyGuides.accountId, accountId),
        eq(miniprogramPrivacyGuides.published, true),
        exactTenantCondition(miniprogramPrivacyGuides.tenantId, account.tenantId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: '该小程序尚未发布隐私指引' });
  return {
    accountId,
    version: row.version,
    title: row.title,
    content: row.content,
    collectedItems: row.collectedItems ?? [],
    contactInfo: row.contactInfo ?? null,
    publishedAt: row.publishedAt ? formatDateTime(row.publishedAt) : null,
  };
}
