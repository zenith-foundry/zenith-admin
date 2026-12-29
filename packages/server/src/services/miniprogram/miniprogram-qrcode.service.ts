import { listOrderBy } from '../../lib/list-order';
import { and, desc, eq, sql } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { db } from '../../db';
import { miniprogramQrcodeImages, miniprogramQrcodes } from '../../db/schema';
import type { MiniprogramQrcodeRow } from '../../db/schema';
import { requireFirstRow } from '../../lib/db-assert';
import { listRows } from '../../lib/list-query';
import { buildWhere, keywordCondition } from '../../lib/where-helpers';
import { exactTenantCondition, tenantScope } from '../../lib/tenant';
import { pickEntity } from '../../lib/entity-map';
import { createMiniProgramCodeImage } from '../../lib/wechat';
import { mapWechatError } from '../../lib/wechat-error';
import type { QueryOutputOf } from '@zenith/shared/core';
import {
  miniprogramQrcodeSchema,
  type CreateMiniprogramQrcodeInput,
  type miniprogramQrcodeContract,
} from '@zenith/shared/miniprogram';
import { ensureMiniprogramAccountExists, requireEnabledMiniprogramAccount } from './miniprogram-account.service';

export function mapMiniprogramQrcode(row: MiniprogramQrcodeRow) {
  return pickEntity(miniprogramQrcodeSchema, row);
}

export async function ensureMiniprogramQrcodeExists(id: number): Promise<MiniprogramQrcodeRow> {
  return requireFirstRow(
    db
      .select()
      .from(miniprogramQrcodes)
      .where(and(eq(miniprogramQrcodes.id, id), tenantScope(miniprogramQrcodes)))
      .limit(1),
    '小程序码不存在',
  );
}

export async function listMiniprogramQrcodes(q: QueryOutputOf<typeof miniprogramQrcodeContract.list>) {
  await ensureMiniprogramAccountExists(q.accountId);
  const where = buildWhere(
    eq(miniprogramQrcodes.accountId, q.accountId),
    tenantScope(miniprogramQrcodes),
    keywordCondition(q.keyword, [miniprogramQrcodes.name, miniprogramQrcodes.scene], 'ilike'),
    q.envVersion ? eq(miniprogramQrcodes.envVersion, q.envVersion) : undefined,
  );
  return listRows({
    page: q.page,
    pageSize: q.pageSize,
    table: miniprogramQrcodes,
    where,
    orderBy: listOrderBy(q.sortBy ? miniprogramQrcodes[q.sortBy] : undefined, q.sortOrder, [
      desc(miniprogramQrcodes.id),
    ]),
    map: mapMiniprogramQrcode,
  });
}

export async function getMiniprogramQrcode(id: number) {
  return mapMiniprogramQrcode(await ensureMiniprogramQrcodeExists(id));
}

/** 生成小程序码（durable 命令 effect 内调用）：调微信 getwxacodeunlimit 并保存图片 */
export async function createMiniprogramQrcode(data: CreateMiniprogramQrcodeInput) {
  const account = await requireEnabledMiniprogramAccount(data.accountId);
  const [dup] = await db
    .select({ id: miniprogramQrcodes.id })
    .from(miniprogramQrcodes)
    .where(
      and(
        eq(miniprogramQrcodes.accountId, data.accountId),
        eq(miniprogramQrcodes.scene, data.scene),
        tenantScope(miniprogramQrcodes),
      ),
    )
    .limit(1);
  if (dup) throw new HTTPException(400, { message: '该场景值已存在' });
  let image: { base64: string; contentType: string };
  try {
    image = await createMiniProgramCodeImage(
      { id: account.id, appId: account.appId, appSecret: account.appSecret, scope: 'miniprogram' },
      { scene: data.scene, page: data.page, envVersion: data.envVersion, width: data.width },
    );
  } catch (err) {
    return mapWechatError(err);
  }
  const page = data.page;
  const created = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(miniprogramQrcodes)
      .values({
        accountId: data.accountId,
        name: data.name,
        scene: data.scene,
        page: page ?? null,
        envVersion: data.envVersion,
        width: data.width,
        scanCount: 0,
        tenantId: account.tenantId,
      })
      .returning();
    await tx.insert(miniprogramQrcodeImages).values({
      qrcodeId: row.id,
      base64: image.base64,
      contentType: image.contentType,
      tenantId: account.tenantId,
    });
    return row;
  });
  return mapMiniprogramQrcode(created);
}

export async function getMiniprogramQrcodeImage(id: number) {
  await ensureMiniprogramQrcodeExists(id);
  const image = await requireFirstRow(
    db
      .select({ base64: miniprogramQrcodeImages.base64, contentType: miniprogramQrcodeImages.contentType })
      .from(miniprogramQrcodeImages)
      .where(and(eq(miniprogramQrcodeImages.qrcodeId, id), tenantScope(miniprogramQrcodeImages)))
      .limit(1),
    '小程序码图片不存在',
  );
  return { base64: image.base64, contentType: image.contentType };
}

export async function deleteMiniprogramQrcode(id: number) {
  await ensureMiniprogramQrcodeExists(id);
  await db.delete(miniprogramQrcodes).where(eq(miniprogramQrcodes.id, id));
}

/** 扫码计数：小程序端携带 scene 登录时累加对应小程序码扫码次数（公开接口调用） */
export async function incrementMiniprogramQrcodeScan(
  accountId: number,
  tenantId: number | null,
  scene: string,
): Promise<void> {
  if (!scene) return;
  await db
    .update(miniprogramQrcodes)
    .set({ scanCount: sql`${miniprogramQrcodes.scanCount} + 1` })
    .where(
      and(
        eq(miniprogramQrcodes.accountId, accountId),
        eq(miniprogramQrcodes.scene, scene),
        exactTenantCondition(miniprogramQrcodes.tenantId, tenantId),
      ),
    );
}
