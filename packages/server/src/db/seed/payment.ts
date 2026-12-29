import {
  tenants,
  paymentMethodConfigs,
  paymentDeductPlans,
  oauth2Clients,
  paymentChannelAccounts,
  paymentChannelConfigs,
  paymentApps,
} from '../schema';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import logger from '../../lib/logger';
import { encryptField } from '../../lib/encryption';
import { SEED_PAYMENT_METHOD_CONFIGS } from '@zenith/shared/seed';
import type { PaymentChannel, PaymentMethod } from '@zenith/shared/payment';
import { SEED_PAYMENT_DEDUCT_PLANS } from '@zenith/shared/seed';
import type { SeedContext } from './context';

export async function seedPaymentConfigs(ctx: SeedContext): Promise<void> {
  const { db } = ctx;
  // ─── 支付方式配置（数据来源：@zenith/shared SEED_PAYMENT_METHOD_CONFIGS）─────────
  const paymentTenantIds = [null, ...(await db.select({ id: tenants.id }).from(tenants)).map((row) => row.id)];
  await db
    .insert(paymentMethodConfigs)
    .values(
      paymentTenantIds.flatMap((tenantId) =>
        SEED_PAYMENT_METHOD_CONFIGS.map(({ method, channel, label, icon, enabled, sort }) => ({
          method: method as PaymentMethod,
          channel: channel as PaymentChannel,
          label,
          icon,
          enabled,
          sort,
          tenantId,
        })),
      ),
    )
    .onConflictDoNothing();
  logger.info('  ✔ Payment method configs seeded (onConflictDoNothing)');

  // ─── 扣款计划（数据来源：@zenith/shared SEED_PAYMENT_DEDUCT_PLANS）──────────────
  await db
    .insert(paymentDeductPlans)
    .overridingSystemValue()
    .values(
      SEED_PAYMENT_DEDUCT_PLANS.map(({ id, name, period, customDays, amount, maxRetries, status, remark }) => ({
        id,
        name,
        period,
        customDays,
        amount,
        maxRetries,
        status,
        remark,
      })),
    )
    .onConflictDoNothing();
  await db.execute(
    sql`SELECT setval('payment_deduct_plans_id_seq', GREATEST((SELECT MAX(id) FROM payment_deduct_plans), 1))`,
  );
  logger.info('  ✔ Payment deduct plans seeded (onConflictDoNothing)');

  // ─── 平台计费收款应用（沙箱，用于 SaaS 租户账单支付联调）──────────────────────────
  let [platformClient] = await db
    .select({ id: oauth2Clients.id })
    .from(oauth2Clients)
    .where(and(isNull(oauth2Clients.tenantId), eq(oauth2Clients.clientId, 'saas-billing-platform-client')))
    .limit(1);
  if (!platformClient) {
    [platformClient] = await db
      .insert(oauth2Clients)
      .values({
        clientId: 'saas-billing-platform-client',
        name: '平台计费收款客户端',
        description: 'SaaS 租户账单收款使用的平台级沙箱客户端',
        isPublic: false,
        signEnabled: true,
        environment: 'sandbox',
        reviewStatus: 'approved',
        status: 'enabled',
        ownerId: ctx.adminId,
        tenantId: null,
      })
      .returning({ id: oauth2Clients.id });
  }
  let [platformAccount] = await db
    .select({ id: paymentChannelAccounts.id })
    .from(paymentChannelAccounts)
    .where(
      and(
        isNull(paymentChannelAccounts.tenantId),
        eq(paymentChannelAccounts.channel, 'wechat'),
        eq(paymentChannelAccounts.environment, 'sandbox'),
        eq(paymentChannelAccounts.merchantId, 'sandbox-platform-mch'),
      ),
    )
    .limit(1);
  if (!platformAccount) {
    [platformAccount] = await db
      .insert(paymentChannelAccounts)
      .values({
        name: '平台计费沙箱商户',
        channel: 'wechat',
        environment: 'sandbox',
        merchantId: 'sandbox-platform-mch',
        subMerchantId: '',
        billTimezone: 'Asia/Shanghai',
        status: 'enabled',
        tenantId: null,
      })
      .returning({ id: paymentChannelAccounts.id });
  }
  let [platformConfig] = await db
    .select({ id: paymentChannelConfigs.id })
    .from(paymentChannelConfigs)
    .where(and(isNull(paymentChannelConfigs.tenantId), eq(paymentChannelConfigs.name, '平台计费沙箱收款')))
    .limit(1);
  if (!platformConfig) {
    [platformConfig] = await db
      .insert(paymentChannelConfigs)
      .values({
        channelAccountId: platformAccount.id,
        name: '平台计费沙箱收款',
        channel: 'wechat',
        status: 'enabled',
        isDefault: false,
        sandbox: true,
        callbackToken: randomBytes(24).toString('base64url'),
        sandboxNotifySecretEncrypted: encryptField(randomBytes(32).toString('base64url'))!,
        wechatAppId: 'sandbox-platform-app',
        wechatMchId: 'sandbox-platform-mch',
        tenantId: null,
      })
      .returning({ id: paymentChannelConfigs.id });
  }
  const [existingPlatformApp] = await db
    .select({ id: paymentApps.id })
    .from(paymentApps)
    .where(and(isNull(paymentApps.tenantId), eq(paymentApps.openClientId, platformClient.id)))
    .limit(1);
  if (!existingPlatformApp) {
    await db.insert(paymentApps).values({
      name: '平台计费收款',
      openClientId: platformClient.id,
      status: 'enabled',
      wechatConfigId: platformConfig.id,
      tenantId: null,
      remark: 'SaaS 租户订阅账单平台收款应用（沙箱）',
    });
  }
  logger.info('  ✔ Platform billing payment app seeded (onConflictDoNothing)');
}
