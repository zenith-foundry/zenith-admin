import { desc, eq, sql } from 'drizzle-orm';
import { db } from '../db';
import { billingSubscriptions, users, licenseEvents } from '../db/schema';
import type { DbExecutor } from '../db/types';
import { config } from '../config';
import { HTTPException } from 'hono/http-exception';
import { getLicenseSnapshot } from './licensing';
import logger from './logger';

const ACTIVE_SUBSCRIPTION_STATUSES = ['trialing', 'active', 'past_due'] as const;

/** 兼容旧调用：租户上限与套餐配额取最小值。 */
export function resolveTenantUserLimit(
  tenantMaxUsers: number | null | undefined,
  packageMaxUsers: number | null | undefined,
): number | null {
  const limits = [tenantMaxUsers, packageMaxUsers].filter((v): v is number => v != null);
  return limits.length > 0 ? Math.min(...limits) : null;
}

/**
 * 返回租户的「最大用户数」有效上限：取当前有效订阅的席位数。
 * 多租户模式关闭 / tenantId 为空 / 无订阅限制时返回 null（不限制）。
 * 订阅已停服/到期/取消时返回 0，禁止继续新增用户。
 */
export async function getTenantUserLimit(
  tenantId: number | null | undefined,
  executor: DbExecutor = db,
): Promise<number | null> {
  if (!config.multiTenantMode || tenantId == null) return null;
  const [subscription] = await executor
    .select({ seats: billingSubscriptions.seats, status: billingSubscriptions.status })
    .from(billingSubscriptions)
    .where(eq(billingSubscriptions.tenantId, tenantId))
    .orderBy(desc(billingSubscriptions.id))
    .limit(1);
  if (!subscription) return 0;
  if (!ACTIVE_SUBSCRIPTION_STATUSES.includes(subscription.status as (typeof ACTIVE_SUBSCRIPTION_STATUSES)[number])) {
    return 0;
  }
  return subscription.seats;
}

// warn 模式席位超限事件限流（每小时最多记一条）
let seatWarnLoggedAt = 0;
const SEAT_WARN_INTERVAL_MS = 60 * 60 * 1000;

/**
 * 在创建用户的同一事务内原子预留席位。
 * 校验部署级 License 席位与租户有效订阅席位（advisory lock 串行化）。
 */
export async function reserveTenantSeats(
  tx: DbExecutor,
  tenantId: number | null | undefined,
  adding = 1,
): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('zenith:user_seats'))`);

  // 部署级 License 席位
  if (config.licenseMode !== 'off') {
    const snapshot = await getLicenseSnapshot();
    const licenseLimit = snapshot.payload?.limits.maxUsers ?? null;
    if (licenseLimit != null) {
      const totalRows = await tx.select({ count: sql<number>`count(*)::int` }).from(users);
      const total = totalRows[0]?.count ?? 0;
      if (total + adding > licenseLimit) {
        if (config.licenseMode === 'required') {
          throw new HTTPException(400, {
            message: `已达 License 席位上限（${licenseLimit}），无法新增用户，请联系供应商扩容`,
          });
        }
        const now = Date.now();
        if (now - seatWarnLoggedAt >= SEAT_WARN_INTERVAL_MS) {
          seatWarnLoggedAt = now;
          void db
            .insert(licenseEvents)
            .values({
              licenseId: snapshot.licenseRowId,
              type: 'limit_warning',
              detail: `用户数（${total + adding}）超出 License 席位上限（${licenseLimit}），warn 模式放行`,
            })
            .catch((err) => logger.warn(`记录席位超限事件失败: ${err}`));
        }
      }
    }
  }

  // 租户订阅席位
  if (!config.multiTenantMode || tenantId == null) return;
  const limit = await getTenantUserLimit(tenantId, tx);
  if (limit == null) return;
  const rows = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(users)
    .where(eq(users.tenantId, tenantId));
  const count = rows[0]?.count ?? 0;
  if (count + adding > limit) {
    throw new HTTPException(400, { message: `该租户席位已达上限（${limit}），无法新增` });
  }
}
