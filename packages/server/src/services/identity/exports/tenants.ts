import { desc } from 'drizzle-orm';
import { db } from '../../../db/index';
import { tenants } from '../../../db/schema';
import { batchIterable } from '../../../lib/excel-export';
import { buildTenantsWhere, loadTenantSubscriptionSummaries, type TenantListFilter } from '../tenants.service';
import { defineExport } from '../../../lib/export-center/registry';
import { RETENTION_7_DAYS, STATUS_ENUM_MAP } from '../../../lib/export-center/presets';
import type { ExportColumn } from '../../../lib/export-center/types';

const columns: ExportColumn[] = [
  { key: 'id', header: 'ID', width: 8, type: 'number' },
  { key: 'name', header: '租户名称', width: 20 },
  { key: 'code', header: '租户编码', width: 16 },
  { key: 'contactName', header: '联系人', width: 14 },
  { key: 'contactPhone', header: '联系电话', width: 16, sensitive: true, maskKey: 'Tenant.contactPhone' },
  { key: 'status', header: '状态', width: 10, enumMap: STATUS_ENUM_MAP },
  { key: 'subscriptionStatus', header: '订阅状态', width: 14 },
  { key: 'planName', header: '当前套餐', width: 16 },
  { key: 'seatLimit', header: '席位上限', width: 12, type: 'number' },
  { key: 'currentPeriodEnd', header: '当前周期结束', width: 22 },
  { key: 'createdAt', header: '创建时间', width: 22, type: 'datetime' },
];

export const tenantsExportDefinition = defineExport<
  TenantListFilter & Record<string, unknown>,
  Record<string, unknown>
>({
  entity: 'system.tenants',
  moduleName: '租户管理',
  filenamePrefix: '租户列表',
  sourcePath: '/system/tenants',
  sheetName: '租户列表',
  platformOnly: true,
  permissions: {
    export: 'system:tenant:list',
    exportRaw: 'system:tenant:export-raw',
    requireExportRawPermission: true,
  },
  execution: { mode: 'sync', syncModeOverridesAsyncPolicies: true },
  retention: RETENTION_7_DAYS,
  columns,
  // 与列表页同源的筛选与分页查询，提交与导出保持一致。
  countRows: async (query) => db.$count(tenants, buildTenantsWhere(query)),
  streamRows: async (query) => {
    const where = buildTenantsWhere(query);
    return batchIterable(async (limit, offset) => {
      const rows = await db.select().from(tenants).where(where).orderBy(desc(tenants.id)).limit(limit).offset(offset);
      const summaries = await loadTenantSubscriptionSummaries(
        db,
        rows.map((row) => row.id),
      );
      return rows.map((row) => ({
        ...row,
        subscriptionStatus: null,
        planName: null,
        planCode: null,
        currentPeriodEnd: null,
        seatLimit: null,
        ...summaries.get(row.id),
      }));
    });
  },
});
