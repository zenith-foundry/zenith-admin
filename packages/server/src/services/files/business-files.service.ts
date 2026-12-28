import { eq, and, inArray, asc, type SQL } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { db } from '../../db';
import { businessFiles, managedFiles } from '../../db/schema';
import type { DbExecutor } from '../../db/types';
import { formatDateTime } from '../../lib/datetime';
import { buildManagedFileProxyUrl, buildPublicFileUrl } from '../../lib/file-storage';
import { tenantCondition, getCreateTenantId } from '../../lib/tenant';
import { currentUser } from '../../lib/context';
import { buildWhere } from '../../lib/where-helpers';
import { getStorageConfigMap } from './files.service';
import { visibleBusinessFileCondition } from './business-file-access.service';

// ─── 业务逻辑 ─────────────────────────────────────────────────────────────────

import type { BusinessFileRow } from '../../db/schema';

export type BusinessFileType = BusinessFileRow['businessType'];

/**
 * 查询某个业务记录的所有附件
 */
async function queryBusinessFiles(where: SQL | undefined) {
  const rows = await db
    .select()
    .from(businessFiles)
    .leftJoin(managedFiles, eq(businessFiles.fileId, managedFiles.id))
    .where(where)
    .orderBy(asc(businessFiles.sortOrder), asc(businessFiles.id));

  const validRows = rows.filter(
    (r): r is typeof r & { managed_files: NonNullable<typeof r.managed_files> } => r.managed_files !== null,
  );
  const configMap = validRows.length > 0 ? await getStorageConfigMap() : new Map();
  return validRows.map((r) => {
    const file = r.managed_files;
    return {
      id: r.business_files.id,
      businessType: r.business_files.businessType,
      businessId: r.business_files.businessId,
      fileId: r.business_files.fileId,
      name: r.business_files.name ?? null,
      category: r.business_files.category ?? null,
      sortOrder: r.business_files.sortOrder ?? 0,
      file: {
        id: file.id,
        originalName: file.originalName,
        size: file.size,
        mimeType: file.mimeType ?? null,
        extension: file.extension ?? null,
        url: buildManagedFileProxyUrl(file.id),
        directUrl: buildPublicFileUrl(file, configMap.get(file.storageConfigId)),
      },
      createdAt: formatDateTime(r.business_files.createdAt),
    };
  });
}

/**
 * 查询某个业务记录的所有附件（供已校验业务记录可见性的内部调用方使用）。
 */
export async function listBusinessFiles(businessType: BusinessFileType, businessId: number) {
  const user = currentUser();
  return queryBusinessFiles(
    buildWhere(
      eq(businessFiles.businessType, businessType),
      eq(businessFiles.businessId, businessId),
      tenantCondition(businessFiles, user),
    ),
  );
}

/**
 * 按当前用户的业务对象可见性查询附件列表；HTTP 直接访问入口必须使用此函数。
 */
export async function listVisibleBusinessFiles(businessType: BusinessFileType, businessId: number) {
  return queryBusinessFiles(
    buildWhere(
      eq(businessFiles.businessType, businessType),
      eq(businessFiles.businessId, businessId),
      await visibleBusinessFileCondition(),
    ),
  );
}

/**
 * 批量保存附件（先删后插，在事务中调用）
 */
export async function saveBusinessFiles(
  executor: DbExecutor,
  businessType: BusinessFileType,
  businessId: number,
  fileIds: string[],
  categories?: Record<string, string | null>,
) {
  const user = currentUser();
  await executor
    .delete(businessFiles)
    .where(
      and(
        eq(businessFiles.businessType, businessType),
        eq(businessFiles.businessId, businessId),
        tenantCondition(businessFiles, user),
      ),
    );

  if (fileIds.length === 0) return;

  // 校验文件存在且属于当前租户
  const files = await executor
    .select()
    .from(managedFiles)
    .where(and(inArray(managedFiles.id, fileIds), tenantCondition(managedFiles, user)));

  if (files.length !== fileIds.length) {
    throw new HTTPException(400, { message: '部分文件不存在或无权关联' });
  }

  await executor.insert(businessFiles).values(
    fileIds.map((fileId, index) => ({
      businessType,
      businessId,
      fileId,
      category: categories?.[fileId] ?? null,
      sortOrder: index,
      tenantId: getCreateTenantId(user),
    })),
  );
}

/**
 * 移除单个附件关联
 */
export async function removeBusinessFile(businessType: BusinessFileType, businessId: number, fileId: string) {
  const [removed] = await db
    .delete(businessFiles)
    .where(
      buildWhere(
        eq(businessFiles.businessType, businessType),
        eq(businessFiles.businessId, businessId),
        eq(businessFiles.fileId, fileId),
        await visibleBusinessFileCondition(),
      ),
    )
    .returning({ id: businessFiles.id });
  if (!removed) throw new HTTPException(404, { message: '业务附件不存在或无权移除' });
  return removed;
}
