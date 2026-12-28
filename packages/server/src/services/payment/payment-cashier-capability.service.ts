import { asc, eq, inArray } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { PAYMENT_CASHIER_METHODS, PAYMENT_METHOD_CHANNEL } from '@zenith/shared/payment';
import type { PaymentCashierMethod, PaymentChannel, PaymentMethod } from '@zenith/shared/payment';
import { db } from '../../db';
import { exactTenantCondition } from '../../lib/tenant';
import { buildWhere } from '../../lib/where-helpers';
import {
  paymentApps,
  paymentChannelConfigs,
  paymentMethodConfigs,
  type PaymentChannelConfigRow,
  type PaymentMethodConfigRow,
} from '../../db/schema';
import { evaluateEffectivePaymentOperation } from './payment-capability-evaluator';

export interface EffectiveCashierMethod {
  method: PaymentCashierMethod;
  label: string;
  icon: string | null;
  channelConfigId: number;
}

export interface PaymentCapabilityApplication {
  id: number;
  name: string;
  status: string;
  tenantId: number | null;
  wechatConfigId: number | null;
  alipayConfigId: number | null;
  unionpayConfigId: number | null;
  openClient: {
    status: string;
    isPublic: boolean;
    signEnabled: boolean;
    tenantId: number | null;
    environment: 'production' | 'sandbox';
  } | null;
}

export interface PaymentCapabilityContext {
  applications: ReadonlyMap<number, PaymentCapabilityApplication>;
  channelConfigs: ReadonlyMap<number, PaymentChannelConfigRow>;
  methodConfigs: ReadonlyMap<PaymentMethod, PaymentMethodConfigRow>;
  enabledMethodRows: readonly PaymentMethodConfigRow[];
}

/** 批量加载支付应用与开放平台客户端状态；供列表/选单一次请求内复用。 */
export async function loadPaymentCapabilityApps(
  tenantId: number | null,
  options: { applicationIds?: readonly number[]; enabledOnly?: boolean } = {},
): Promise<PaymentCapabilityApplication[]> {
  const appIds = options.applicationIds ? [...new Set(options.applicationIds)] : undefined;
  if (appIds && appIds.length === 0) return [];
  const where = buildWhere(
    exactTenantCondition(paymentApps.tenantId, tenantId),
    options.enabledOnly ? eq(paymentApps.status, 'enabled') : undefined,
    appIds ? inArray(paymentApps.id, appIds) : undefined,
  );
  const rows = await db.query.paymentApps.findMany({
    where,
    orderBy: asc(paymentApps.id),
    with: {
      openClient: {
        columns: { status: true, isPublic: true, signEnabled: true, tenantId: true, environment: true },
      },
    },
  });
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    status: row.status,
    tenantId: row.tenantId,
    wechatConfigId: row.wechatConfigId,
    alipayConfigId: row.alipayConfigId,
    unionpayConfigId: row.unionpayConfigId,
    openClient: row.openClient
      ? {
          status: row.openClient.status,
          isPublic: row.openClient.isPublic,
          signEnabled: row.openClient.signEnabled,
          tenantId: row.openClient.tenantId,
          environment: row.openClient.environment as 'production' | 'sandbox',
        }
      : null,
  }));
}

/** 预加载租户的渠道配置与支付方式配置，后续判断全部在内存完成。 */
export async function loadPaymentCapabilityContext(
  tenantId: number | null,
  apps: readonly PaymentCapabilityApplication[],
): Promise<PaymentCapabilityContext> {
  const configIds = [
    ...new Set(
      apps
        .flatMap((app) => [app.wechatConfigId, app.alipayConfigId, app.unionpayConfigId])
        .filter((id): id is number => id != null),
    ),
  ];
  const [configRows, methodRows] = await Promise.all([
    configIds.length > 0
      ? db.select().from(paymentChannelConfigs).where(inArray(paymentChannelConfigs.id, configIds))
      : Promise.resolve([] as PaymentChannelConfigRow[]),
    db
      .select()
      .from(paymentMethodConfigs)
      .where(exactTenantCondition(paymentMethodConfigs.tenantId, tenantId))
      .orderBy(asc(paymentMethodConfigs.sort), asc(paymentMethodConfigs.id)),
  ]);
  return {
    applications: new Map(apps.map((app) => [app.id, app])),
    channelConfigs: new Map(configRows.map((row) => [row.id, row])),
    methodConfigs: new Map(methodRows.map((row) => [row.method as PaymentMethod, row])),
    enabledMethodRows: methodRows.filter((row) => row.enabled),
  };
}

/** 与 resolveApplicationChannelConfig 同口径的前置校验；数据已由 context 预加载。 */
export function resolveApplicationRouteFromContext(
  context: PaymentCapabilityContext,
  applicationId: number,
  channel: PaymentChannel,
): { appId: number; channelConfigId: number; tenantId: number | null } {
  const app = context.applications.get(applicationId);
  if (!app) throw new HTTPException(400, { message: '支付应用不存在或不属于当前租户' });
  if (app.status !== 'enabled') throw new HTTPException(400, { message: `支付应用已停用：${app.name}` });
  const client = app.openClient;
  if (!client || client.status !== 'enabled' || client.isPublic || !client.signEnabled) {
    throw new HTTPException(400, { message: '支付应用绑定的开放平台应用不可用' });
  }
  if ((client.tenantId ?? null) !== (app.tenantId ?? null)) {
    throw new HTTPException(409, { message: '开放平台应用与支付应用租户不一致，请重新绑定同租户应用' });
  }
  const configId =
    channel === 'wechat' ? app.wechatConfigId : channel === 'alipay' ? app.alipayConfigId : app.unionpayConfigId;
  if (!configId) throw new HTTPException(400, { message: `应用「${app.name}」未绑定${channel}渠道配置` });
  const config = context.channelConfigs.get(configId);
  if (
    !config ||
    config.channel !== channel ||
    config.status !== 'enabled' ||
    (config.tenantId ?? null) !== (app.tenantId ?? null)
  ) {
    throw new HTTPException(400, { message: `应用「${app.name}」绑定的渠道配置无效或不属于同一租户` });
  }
  if (config.sandbox !== (client.environment === 'sandbox')) {
    throw new HTTPException(400, { message: '支付应用与渠道配置环境不一致' });
  }
  return { appId: app.id, channelConfigId: configId, tenantId: app.tenantId ?? null };
}

/** 在已预加载的上下文中计算收银台可用支付方式，不产生额外数据库查询。 */
export async function effectiveCashierMethodsFromContext(
  context: PaymentCapabilityContext,
  input: {
    applicationId: number;
    currency?: string;
    allowedMethods?: readonly PaymentCashierMethod[];
    fixedMethod?: PaymentCashierMethod | null;
  },
): Promise<EffectiveCashierMethod[]> {
  const allowedMethods = input.allowedMethods ?? PAYMENT_CASHIER_METHODS;
  const candidates = input.fixedMethod
    ? allowedMethods.filter((method) => method === input.fixedMethod)
    : [...allowedMethods];
  if (candidates.length === 0) return [];

  const result: EffectiveCashierMethod[] = [];
  for (const methodRow of context.enabledMethodRows) {
    const method = methodRow.method as PaymentCashierMethod;
    if (!candidates.includes(method)) continue;
    try {
      const route = resolveApplicationRouteFromContext(context, input.applicationId, PAYMENT_METHOD_CHANNEL[method]);
      const configRow = context.channelConfigs.get(route.channelConfigId);
      if (!configRow) continue;
      const { decision } = await evaluateEffectivePaymentOperation({
        configRow,
        operation: 'payment.create',
        method,
        currency: input.currency ?? 'CNY',
        methodConfigs: context.methodConfigs,
      });
      if (!decision.supported) continue;
      result.push({
        method,
        label: methodRow.label,
        icon: methodRow.icon ?? null,
        channelConfigId: configRow.id,
      });
    } catch (error) {
      if (error instanceof HTTPException) continue;
      throw error;
    }
  }
  return result;
}

export async function listEffectiveCashierMethods(input: {
  tenantId: number | null;
  applicationId: number;
  currency?: string;
  allowedMethods?: readonly PaymentCashierMethod[];
  fixedMethod?: PaymentCashierMethod | null;
}): Promise<EffectiveCashierMethod[]> {
  const allowedMethods = input.allowedMethods ?? PAYMENT_CASHIER_METHODS;
  const candidates = input.fixedMethod
    ? allowedMethods.filter((method) => method === input.fixedMethod)
    : [...allowedMethods];
  if (candidates.length === 0) return [];

  const apps = await loadPaymentCapabilityApps(input.tenantId, { applicationIds: [input.applicationId] });
  const context = await loadPaymentCapabilityContext(input.tenantId, apps);
  return effectiveCashierMethodsFromContext(context, input);
}

export async function assertEffectiveCashierMethod(input: {
  tenantId: number | null;
  applicationId: number;
  method: PaymentCashierMethod;
  currency?: string;
  allowedMethods?: readonly PaymentCashierMethod[];
}): Promise<EffectiveCashierMethod> {
  const [available] = await listEffectiveCashierMethods({
    tenantId: input.tenantId,
    applicationId: input.applicationId,
    currency: input.currency,
    allowedMethods: input.allowedMethods,
    fixedMethod: input.method,
  });
  if (!available) {
    throw new HTTPException(400, {
      message: `支付应用绑定的商户配置当前不支持支付方式 ${input.method}`,
    });
  }
  return available;
}
