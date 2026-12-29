import { publishRoleVersion } from './authority-write.service';
import { explicitPermissionCodesForPageIds } from '@zenith/shared/seed/menus';
import { availableNavigation, readPageAccessRows } from '../../lib/page-access';
import { availablePermissionCodes } from './permission-catalog.service';
import { getTenantPackageFeatureSet } from '../../lib/tenant-package';
import { buildListResult } from '../../lib/list-query';
import { requireRow } from '../../lib/db-assert';
import { eq, and, ne, desc, sql, or, inArray } from 'drizzle-orm';
import crypto from 'node:crypto';
import { hashPassword } from '../../lib/password';
import { keywordCondition, buildWhere, withPagination } from '../../lib/where-helpers';
import type { QueryOutputOf } from '@zenith/shared/core';
import { tenantContract, tenantSchema, type Tenant, type TenantStats } from '@zenith/shared/identity';
import { pickEntity } from '../../lib/entity-map';
import { db } from '../../db';
import {
  tenants,
  users,
  departments,
  roles,
  positions,
  billingSubscriptions,
  billingPlans,
  billingPlanVersionFeatures,
  userRoles,
  roleMenus,
  userSignatures,
  type TenantRow,
} from '../../db/schema';
import { reserveTenantSeats } from '../../lib/tenant-quota';
import { isPgForeignKeyViolation } from '../../lib/db-errors';
import type { DbTransaction, DbExecutor } from '../../db/types';
import { HTTPException } from 'hono/http-exception';
import { forceLogoutAllByUsers } from '../../lib/session-manager';
import { isPlatformAdmin, isTenantActive } from '../../lib/tenant';
import { currentUserOrNull } from '../../lib/context';
import logger from '../../lib/logger';
import { validatePassword } from '@zenith/shared/settings';
import { getSettings } from '../../lib/settings';
import { formatNullableDateTime } from '../../lib/datetime';
import { registerRevealSource } from '../../lib/data-mask/reveal';
import { releaseIdentitySignatures } from './user-signature-lifecycle';
import { config } from '../../config';
import { provisionTenantDefaults } from '../../db/tenant-defaults';
import { createSubscriptionWithin } from '../billing/subscription.service';
import { getTenantSubscriptionRow } from '../billing/subscription-helpers';
import { invalidateTenantEntitlements } from '../../lib/tenant-package';

interface TenantSubscriptionSummary {
  subscriptionStatus?: string | null;
  planName?: string | null;
  planCode?: string | null;
  currentPeriodEnd?: string | null;
  seatLimit?: number | null;
}

export function mapTenant(row: TenantRow, extra: TenantSubscriptionSummary = {}): Tenant {
  return pickEntity(tenantSchema, row, {
    subscriptionStatus: extra.subscriptionStatus ?? null,
    planName: extra.planName ?? null,
    planCode: extra.planCode ?? null,
    currentPeriodEnd: extra.currentPeriodEnd ?? null,
    seatLimit: extra.seatLimit ?? null,
    remark: row.remark ?? null,
  });
}

function mapSubscriptionSummary(row: {
  status: string;
  seats: number;
  currentPeriodEnd: Date | null;
  planName: string;
  planCode: string;
}): TenantSubscriptionSummary {
  return {
    subscriptionStatus: row.status,
    planName: row.planName,
    planCode: row.planCode,
    currentPeriodEnd: formatNullableDateTime(row.currentPeriodEnd),
    seatLimit: row.seats,
  };
}

const subscriptionSummaryColumns = {
  status: billingSubscriptions.status,
  seats: billingSubscriptions.seats,
  currentPeriodEnd: billingSubscriptions.currentPeriodEnd,
  planName: billingPlans.name,
  planCode: billingPlans.code,
};

async function loadTenantSubscriptionSummary(
  executor: DbExecutor,
  tenantId: number,
): Promise<TenantSubscriptionSummary> {
  const [row] = await executor
    .select(subscriptionSummaryColumns)
    .from(billingSubscriptions)
    .innerJoin(billingPlans, eq(billingPlans.id, billingSubscriptions.planId))
    .where(eq(billingSubscriptions.tenantId, tenantId))
    .orderBy(desc(billingSubscriptions.id))
    .limit(1);
  return row ? mapSubscriptionSummary(row) : {};
}

/** 批量加载每个租户最新订阅摘要，查询数与页大小无关。 */
export async function loadTenantSubscriptionSummaries(
  executor: DbExecutor,
  tenantIds: number[],
): Promise<Map<number, TenantSubscriptionSummary>> {
  if (tenantIds.length === 0) return new Map();
  const rows = await executor
    .select({ tenantId: billingSubscriptions.tenantId, ...subscriptionSummaryColumns })
    .from(billingSubscriptions)
    .innerJoin(billingPlans, eq(billingPlans.id, billingSubscriptions.planId))
    .where(inArray(billingSubscriptions.tenantId, tenantIds))
    .orderBy(desc(billingSubscriptions.id));
  const summaries = new Map<number, TenantSubscriptionSummary>();
  for (const row of rows) {
    if (!summaries.has(row.tenantId)) summaries.set(row.tenantId, mapSubscriptionSummary(row));
  }
  return summaries;
}

export type TenantListFilter = Omit<QueryOutputOf<typeof tenantContract.list>, 'page' | 'pageSize'>;

/** 列表与导出共用的筛选条件 */
export function buildTenantsWhere(q: TenantListFilter) {
  return buildWhere(keywordCondition(q.keyword, [tenants.name]), q.status ? eq(tenants.status, q.status) : undefined);
}

export async function listTenants(q: QueryOutputOf<typeof tenantContract.list>) {
  const { page, pageSize } = q;
  const where = buildTenantsWhere(q);
  return buildListResult({
    page,
    pageSize,
    count: () => db.$count(tenants, where),
    rows: async () => {
      const rows = await withPagination(
        db.select().from(tenants).where(where).orderBy(desc(tenants.id)).$dynamic(),
        page,
        pageSize,
      );
      const tenantIds = rows.map((row) => row.id);
      const [summaries, userCountRows] = await Promise.all([
        loadTenantSubscriptionSummaries(db, tenantIds),
        tenantIds.length === 0
          ? Promise.resolve([] as Array<{ tenantId: number | null; count: number }>)
          : db
              .select({ tenantId: users.tenantId, count: sql<number>`count(*)::int` })
              .from(users)
              .where(inArray(users.tenantId, tenantIds))
              .groupBy(users.tenantId),
      ]);
      const userCounts = new Map(userCountRows.map((row) => [row.tenantId, row.count]));
      return rows.map((row) => ({
        ...mapTenant(row, summaries.get(row.id)),
        userCount: userCounts.get(row.id) ?? 0,
      }));
    },
  });
}

/** 单个租户的用量与统计概览 */
export async function getTenantStats(id: number): Promise<TenantStats> {
  const [tenantRow] = await db.select().from(tenants).where(eq(tenants.id, id)).limit(1);
  const tenant = requireRow(tenantRow, '租户不存在');
  const summary = await loadTenantSubscriptionSummary(db, id);
  const subscription = await getTenantSubscriptionRow(db, id);
  const [userCount, departmentCount, roleCount, positionCount, featureCount] = await Promise.all([
    db.$count(users, eq(users.tenantId, id)),
    db.$count(departments, eq(departments.tenantId, id)),
    db.$count(roles, eq(roles.tenantId, id)),
    db.$count(positions, eq(positions.tenantId, id)),
    subscription == null
      ? Promise.resolve(0)
      : db.$count(billingPlanVersionFeatures, eq(billingPlanVersionFeatures.planVersionId, subscription.planVersionId)),
  ]);
  return {
    id: tenant.id,
    name: tenant.name,
    code: tenant.code,
    status: tenant.status,
    userCount,
    seatLimit: summary.seatLimit ?? null,
    subscriptionStatus: summary.subscriptionStatus ?? null,
    planName: summary.planName ?? null,
    currentPeriodEnd: summary.currentPeriodEnd ?? null,
    departmentCount,
    roleCount,
    positionCount,
    featureCount,
  };
}

export async function listAllTenants() {
  return db
    .select({ id: tenants.id, name: tenants.name, code: tenants.code, status: tenants.status })
    .from(tenants)
    .orderBy(tenants.id);
}

export async function getTenant(id: number): Promise<Tenant> {
  const [row] = await db.select().from(tenants).where(eq(tenants.id, id)).limit(1);
  const tenant = requireRow(row, '租户不存在');
  return mapTenant(tenant, await loadTenantSubscriptionSummary(db, id));
}

// 按需查看明文（联系电话）：租户数据是平台级元数据，只有平台管理员可查看
registerRevealSource('Tenant', async (id) => {
  const user = currentUserOrNull();
  if (!user || !isPlatformAdmin(user)) return null;
  return getTenant(id) as Promise<Record<string, unknown>>;
});

export interface CreateTenantInput {
  name: string;
  code: string;
  logo?: string;
  contactName?: string;
  contactPhone?: string;
  status: 'enabled' | 'disabled';
  remark?: string;
  planCode?: string;
  planVersionId?: number;
  interval?: 'month' | 'year';
  trialDays?: number;
  adminUsername?: string;
  adminPassword?: string;
  adminNickname?: string;
  adminEmail?: string;
}

/** 生成满足常见密码策略的随机初始密码（大小写+数字+特殊字符，16 位） */
function generateInitialPassword(): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const special = '!@#$%';
  const all = upper + lower + digits + special;
  const pick = (chars: string) => chars[crypto.randomInt(chars.length)];
  const base = [pick(upper), pick(lower), pick(digits), pick(special)];
  while (base.length < 16) base.push(pick(all));
  for (let i = base.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [base[i], base[j]] = [base[j], base[i]];
  }
  return base.join('');
}

async function resolveInitialMenuIds(tx: DbTransaction, tenantId: number): Promise<number[]> {
  const [pages, features] = await Promise.all([readPageAccessRows(tx), getTenantPackageFeatureSet(tenantId, tx)]);
  return availableNavigation(pages, features, false)
    .filter((page) => page.type === 'menu')
    .map((page) => page.id);
}

export const TENANT_ADMIN_ROLE_CODE = 'tenant_admin';

export interface TenantAdminInput {
  username: string;
  nickname: string;
  email: string;
  passwordHash: string;
}

/** 在已有事务内初始化租户管理员角色和账号（用于平台创建与自助注册共用）。 */
export async function provisionTenantAdminWithin(
  tx: DbTransaction,
  tenantId: number,
  admin: TenantAdminInput,
): Promise<{ roleId: number; user: typeof users.$inferSelect }> {
  const [adminRole] = await tx
    .insert(roles)
    .values({
      name: '租户管理员',
      code: TENANT_ADMIN_ROLE_CODE,
      description: '租户创建时自动初始化的管理员角色',
      status: 'enabled',
      dataScope: 'all',
      tenantId,
    })
    .returning();
  const menuIds = await resolveInitialMenuIds(tx, tenantId);
  if (menuIds.length > 0) {
    await tx.insert(roleMenus).values(menuIds.map((menuId) => ({ roleId: adminRole.id, menuId })));
  }
  const codes = await availablePermissionCodes(
    explicitPermissionCodesForPageIds(menuIds, ['system:async-task:cleanup', 'system:async-task:config']),
    tenantId,
    tx,
  );
  await publishRoleVersion(tx, adminRole.id, tenantId, codes, menuIds);

  await reserveTenantSeats(tx, tenantId);
  const [adminUser] = await tx
    .insert(users)
    .values({
      username: admin.username,
      nickname: admin.nickname || '租户管理员',
      email: admin.email,
      password: admin.passwordHash,
      status: 'enabled',
      tenantId,
    })
    .returning();
  await tx.insert(userRoles).values({ userId: adminUser.id, roleId: adminRole.id });
  return { roleId: adminRole.id, user: adminUser };
}

export async function createTenant(data: CreateTenantInput) {
  const {
    adminUsername,
    adminPassword,
    adminNickname,
    adminEmail,
    planCode,
    planVersionId,
    interval,
    trialDays,
    ...tenantData
  } = data;
  const [existing] = await db.select().from(tenants).where(eq(tenants.code, tenantData.code)).limit(1);
  if (existing) throw new HTTPException(400, { message: '租户编码已存在' });

  let initialPassword: string | undefined;
  if (adminUsername) {
    if (adminPassword) {
      const policy = (await getSettings('identitySecurity')).password;
      const policyError = validatePassword(adminPassword, policy);
      if (policyError) throw new HTTPException(400, { message: `管理员密码不符合策略：${policyError}` });
      initialPassword = adminPassword;
    } else {
      initialPassword = generateInitialPassword();
    }
  }
  const billingSettings = await getSettings('billing');
  const passwordHash = adminUsername && initialPassword ? await hashPassword(initialPassword) : null;

  const created = await db
    .transaction(async (tx) => {
      const [row] = await tx
        .insert(tenants)
        .values({
          name: tenantData.name,
          code: tenantData.code,
          logo: tenantData.logo ?? null,
          contactName: tenantData.contactName ?? null,
          contactPhone: tenantData.contactPhone ?? null,
          status: tenantData.status,
          remark: tenantData.remark ?? null,
        })
        .returning();
      if (config.multiTenantMode) await provisionTenantDefaults(tx, row.id);
      await createSubscriptionWithin(tx, {
        tenantId: row.id,
        planCode: planCode ?? (planVersionId ? undefined : billingSettings.defaultTrialPlanCode),
        planVersionId,
        interval: interval ?? 'month',
        trialDays,
        source: 'admin_assign',
        generateInvoice: false,
        invoicePrefix: billingSettings.invoicePrefix,
        invoiceDueDays: billingSettings.invoiceDueDays,
      });
      if (!adminUsername || !passwordHash) return { tenant: row, initialAdmin: null };

      const email = adminEmail || `${adminUsername}@${row.code}.tenant`;
      await provisionTenantAdminWithin(tx, row.id, {
        username: adminUsername,
        nickname: adminNickname || '租户管理员',
        email,
        passwordHash,
      });
      return {
        tenant: row,
        initialAdmin: { username: adminUsername, email, password: initialPassword! },
      };
    })
    .catch((err: unknown) => {
      if (isPgForeignKeyViolation(err)) throw new HTTPException(400, { message: '套餐不存在' });
      throw err;
    });

  invalidateTenantEntitlements(created.tenant.id);
  const tenant = await getTenant(created.tenant.id);
  return { ...tenant, ...(created.initialAdmin ? { initialAdmin: created.initialAdmin } : {}) };
}

export async function updateTenant(
  id: number,
  data: Partial<
    Pick<CreateTenantInput, 'name' | 'code' | 'logo' | 'contactName' | 'contactPhone' | 'status' | 'remark'>
  >,
): Promise<Tenant> {
  if (data.code) {
    const [dup] = await db
      .select()
      .from(tenants)
      .where(and(eq(tenants.code, data.code), ne(tenants.id, id)))
      .limit(1);
    if (dup) throw new HTTPException(400, { message: '租户编码已存在' });
  }
  const [row] = await db
    .update(tenants)
    .set({
      ...(data.name !== undefined ? { name: data.name } : {}),
      ...(data.code !== undefined ? { code: data.code } : {}),
      ...(data.logo !== undefined ? { logo: data.logo } : {}),
      ...(data.contactName !== undefined ? { contactName: data.contactName } : {}),
      ...(data.contactPhone !== undefined ? { contactPhone: data.contactPhone } : {}),
      ...(data.status !== undefined ? { status: data.status } : {}),
      ...(data.remark !== undefined ? { remark: data.remark } : {}),
    })
    .where(eq(tenants.id, id))
    .returning();
  requireRow(row, '租户不存在');
  if (data.status !== undefined && !isTenantActive(row)) {
    await revokeTenantSessions(id);
  }
  if (data.status !== undefined) invalidateTenantEntitlements(id);
  return getTenant(id);
}

/**
 * 吊销某租户下全部用户的在线会话（access token 拉黑 + refresh 授权撤销 + 在线会话删除）。
 */
export async function revokeTenantSessions(tenantId: number): Promise<number> {
  try {
    const tenantUsers = await db.select({ id: users.id }).from(users).where(eq(users.tenantId, tenantId));
    const tokens = await forceLogoutAllByUsers(tenantUsers.map((u) => u.id));
    return tokens.length;
  } catch (err) {
    logger.error('吊销租户用户会话失败', { tenantId, err });
    return 0;
  }
}

export async function deleteTenant(id: number) {
  await db.transaction(async (tx) => {
    const [tenant] = await tx.select({ id: tenants.id }).from(tenants).where(eq(tenants.id, id)).for('update').limit(1);
    requireRow(tenant, '租户不存在');
    const tenantUsers = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.tenantId, id))
      .orderBy(users.id)
      .for('update');
    await releaseIdentitySignatures(
      tx,
      or(
        eq(userSignatures.tenantId, id),
        tenantUsers.length
          ? inArray(
              userSignatures.userId,
              tenantUsers.map((user) => user.id),
            )
          : undefined,
      )!,
      id,
    );
    await tx.delete(tenants).where(eq(tenants.id, id));
  });
}

export async function getTenantBeforeAudit(id: number) {
  const [row] = await db.select().from(tenants).where(eq(tenants.id, id)).limit(1);
  if (!row) return null;
  return mapTenant(row, await loadTenantSubscriptionSummary(db, id));
}
