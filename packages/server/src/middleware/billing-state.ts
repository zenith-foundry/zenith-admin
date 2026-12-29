import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { config } from '../config';
import { getTenantBillingStatus } from '../lib/tenant-package';

const SUSPENDED_STATUSES = new Set(['suspended', 'expired', 'canceled']);

/** 停服/到期/取消后仍可访问的路径（认证、计费自助、个人设置与公开只读能力）。 */
const ALLOWED_PREFIXES = [
  '/api/auth/',
  '/api/billing/me/',
  '/api/settings/',
  '/api/frontend-errors',
  '/api/health',
  '/api/ws',
  '/api/announcements',
];

function isAllowedWhenBlocked(path: string): boolean {
  return ALLOWED_PREFIXES.some((prefix) => path.startsWith(prefix));
}

/**
 * 租户计费状态门禁：多租户模式下，租户订阅处于 suspended/expired/canceled 时
 * 仅允许访问认证、计费自助、个人偏好等白名单接口，其余业务接口返回 403。
 * 平台管理员（tenantId === null）不受限制；单租户模式直接跳过。
 */
export async function assertTenantBillingAccess(c: Context, tenantId: number | null | undefined): Promise<void> {
  if (!config.multiTenantMode || tenantId == null) return;
  const status = await getTenantBillingStatus(tenantId);
  if (!status || !SUSPENDED_STATUSES.has(status)) return;
  if (isAllowedWhenBlocked(c.req.path)) return;
  throw new HTTPException(403, {
    message: '当前租户订阅已停服或到期，请前往「订阅总览」支付账单后继续使用',
  });
}
