import crypto from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import type { RegisterWorkspaceInput } from '@zenith/shared/identity';
import { validatePassword } from '@zenith/shared/settings';
import { db } from '../../db';
import { billingPlans, tenants } from '../../db/schema';
import { config } from '../../config';
import { getSettings } from '../../lib/settings';
import { hashPassword } from '../../lib/password';
import { provisionTenantDefaults } from '../../db/tenant-defaults';
import { createSubscriptionWithin } from '../billing/subscription.service';
import { finalizeLogin } from './auth.service';
import { provisionTenantAdminWithin } from './tenants.service';
import { invalidateTenantEntitlements } from '../../lib/tenant-package';

function generateTenantCode(): string {
  return `t${crypto.randomBytes(4).toString('hex')}`;
}

export async function registerWorkspace(input: RegisterWorkspaceInput & { ip: string; ua: string }) {
  if (!config.multiTenantMode) {
    throw new HTTPException(403, { message: '单租户模式下不支持自助创建租户工作区' });
  }
  const [authSettings, billingSettings] = await Promise.all([getSettings('auth'), getSettings('billing')]);
  if (!authSettings.allowRegistration) throw new HTTPException(403, { message: '系统已关闭注册功能' });
  if (!billingSettings.selfServiceSignupEnabled) {
    throw new HTTPException(403, { message: '系统尚未开放自助注册开通租户' });
  }
  const passwordError = validatePassword(input.password, await passwordPolicyForPlatform());
  if (passwordError) throw new HTTPException(400, { message: passwordError });

  const [plan] = await db
    .select({ id: billingPlans.id })
    .from(billingPlans)
    .where(
      and(
        eq(billingPlans.code, input.planCode),
        eq(billingPlans.status, 'enabled'),
        eq(billingPlans.visibility, 'public'),
      ),
    )
    .limit(1);
  if (!plan) throw new HTTPException(400, { message: '所选套餐不存在或不可公开订阅' });

  let tenantCode = input.tenantCode;
  if (tenantCode) {
    const [existing] = await db.select({ id: tenants.id }).from(tenants).where(eq(tenants.code, tenantCode)).limit(1);
    if (existing) throw new HTTPException(400, { message: '租户编码已存在，请更换' });
  } else {
    for (let i = 0; i < 10; i += 1) {
      const candidate = generateTenantCode();
      const [existing] = await db.select({ id: tenants.id }).from(tenants).where(eq(tenants.code, candidate)).limit(1);
      if (!existing) {
        tenantCode = candidate;
        break;
      }
    }
    if (!tenantCode) throw new HTTPException(500, { message: '生成租户编码失败，请重试' });
  }

  const passwordHash = await hashPassword(input.password);
  const created = await db.transaction(async (tx) => {
    const [tenant] = await tx
      .insert(tenants)
      .values({
        name: input.tenantName,
        code: tenantCode!,
        contactName: input.nickname,
        status: 'enabled',
      })
      .returning();
    await provisionTenantDefaults(tx, tenant.id);
    await createSubscriptionWithin(tx, {
      tenantId: tenant.id,
      planCode: input.planCode,
      interval: input.interval,
      source: 'self_service',
      generateInvoice: true,
      invoicePrefix: billingSettings.invoicePrefix,
      invoiceDueDays: billingSettings.invoiceDueDays,
    });
    const { user } = await provisionTenantAdminWithin(tx, tenant.id, {
      username: input.username,
      nickname: input.nickname,
      email: input.email,
      passwordHash,
    });
    return { tenant, user };
  });
  invalidateTenantEntitlements(created.tenant.id);

  const response = await finalizeLogin(
    created.user,
    { ip: input.ip, ua: input.ua },
    { logMessage: '创建租户工作区并登录成功', loginAudit: { protocol: 'password' } },
  );
  return { ...response, tenantCode };
}

async function passwordPolicyForPlatform() {
  const settings = await getSettings('identitySecurity');
  return settings.password;
}
