import { and, eq, sql } from 'drizzle-orm';
import type { NotificationRecipient } from '@zenith/shared/messaging';
import type { DeliveryContext, DeliveryResult, NotificationChannelAdapter } from '../types';
import { db } from '../../../db';
import {
  miniprogramAccounts,
  miniprogramNotifyBindings,
  miniprogramSubscribeConsents,
  miniprogramSubscribeSends,
  miniprogramUsers,
} from '../../../db/schema';
import { formatDateTime } from '../../datetime';
import { exactTenantCondition, inheritedTenantCondition } from '../../tenant';
import { renderTemplate } from '../../sms-sender';
import { sendSubscribeMessage, WechatApiError } from '../../wechat';

type SubscribeState = 'developer' | 'trial' | 'formal';

interface EffectiveMiniprogramConfig {
  accountId: number;
  templateId: string;
  page?: string | null;
  miniprogramState: SubscribeState;
  data: Record<string, string>;
}

function normalizeState(value: string): SubscribeState {
  return value === 'developer' || value === 'trial' ? value : 'formal';
}

/** 地址形如 `accountId:openid`（多个候选用逗号分隔），由 resolveAddress 生成 */
function parseAddress(address: string): Map<number, string> {
  const map = new Map<number, string>();
  for (const pair of address.split(',')) {
    const sep = pair.indexOf(':');
    if (sep <= 0) continue;
    const accountId = Number(pair.slice(0, sep));
    const openid = pair.slice(sep + 1);
    if (Number.isInteger(accountId) && accountId > 0 && openid) map.set(accountId, openid);
  }
  return map;
}

async function loadNotifyBinding(eventKey: string, tenantId: number | null) {
  const [row] = await db
    .select({
      accountId: miniprogramNotifyBindings.accountId,
      templateId: miniprogramNotifyBindings.templateId,
      page: miniprogramNotifyBindings.page,
      miniprogramState: miniprogramNotifyBindings.miniprogramState,
      dataMapping: miniprogramNotifyBindings.dataMapping,
    })
    .from(miniprogramNotifyBindings)
    .where(
      and(
        eq(miniprogramNotifyBindings.eventKey, eventKey),
        eq(miniprogramNotifyBindings.status, 'enabled'),
        inheritedTenantCondition(miniprogramNotifyBindings.tenantId, tenantId),
      ),
    )
    .orderBy(sql`${miniprogramNotifyBindings.tenantId} desc nulls last`)
    .limit(1);
  return row ?? null;
}

function resolveConfig(
  ctx: DeliveryContext,
  binding: Awaited<ReturnType<typeof loadNotifyBinding>> | null,
): EffectiveMiniprogramConfig | null {
  const explicit = ctx.options?.miniprogram;
  if (explicit?.accountId && explicit.templateId) {
    return {
      accountId: explicit.accountId,
      templateId: explicit.templateId,
      page: explicit.page,
      miniprogramState: normalizeState(explicit.miniprogramState ?? 'formal'),
      data: explicit.data ?? {},
    };
  }
  if (!binding) return null;
  return {
    accountId: binding.accountId,
    templateId: binding.templateId,
    page: binding.page,
    miniprogramState: normalizeState(binding.miniprogramState),
    data: binding.dataMapping ?? {},
  };
}

async function recordSendLog(values: {
  accountId: number;
  templateId: string;
  openid: string;
  page: string | null;
  data: Record<string, unknown>;
  status: 'success' | 'failed';
  errcode: number | null;
  errMsg: string | null;
  tenantId: number | null;
}): Promise<number> {
  const [log] = await db
    .insert(miniprogramSubscribeSends)
    .values(values)
    .returning({ id: miniprogramSubscribeSends.id });
  return log.id;
}

export const miniprogramAdapter: NotificationChannelAdapter = {
  channel: 'miniprogram',

  async resolveAddress(recipient: NotificationRecipient, options): Promise<string | null> {
    if (recipient.type !== 'member') return null;
    const accountId = options?.miniprogram?.accountId;
    const rows = await db
      .select({ accountId: miniprogramUsers.accountId, openid: miniprogramUsers.openid })
      .from(miniprogramUsers)
      .where(
        and(
          eq(miniprogramUsers.memberId, recipient.id),
          eq(miniprogramUsers.status, 'active'),
          accountId ? eq(miniprogramUsers.accountId, accountId) : undefined,
        ),
      )
      .limit(20);
    if (rows.length === 0) return null;
    return rows.map((row) => `${row.accountId}:${row.openid}`).join(',');
  },

  async send(ctx: DeliveryContext): Promise<DeliveryResult> {
    if (ctx.target.recipient.type !== 'member') return { suppressed: 'source_unavailable' };
    const addressMap = parseAddress(ctx.target.address);
    const binding = ctx.options?.miniprogram?.accountId ? null : await loadNotifyBinding(ctx.eventKey, ctx.tenantId);
    const config = resolveConfig(ctx, binding);
    if (!config) return { suppressed: 'source_unavailable' };
    const openid = addressMap.get(config.accountId);
    if (!openid) return { suppressed: 'source_unavailable' };

    const [account] = await db
      .select({
        id: miniprogramAccounts.id,
        appId: miniprogramAccounts.appId,
        appSecret: miniprogramAccounts.appSecret,
      })
      .from(miniprogramAccounts)
      .where(
        and(
          eq(miniprogramAccounts.id, config.accountId),
          eq(miniprogramAccounts.status, 'enabled'),
          exactTenantCondition(miniprogramAccounts.tenantId, ctx.tenantId),
        ),
      )
      .limit(1);
    if (!account) return { suppressed: 'source_unavailable' };

    const templateVars = { now: formatDateTime(new Date()), ...ctx.vars };
    const rendered: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(config.data)) {
      rendered[key] = { value: renderTemplate(value, templateVars) };
    }

    try {
      await sendSubscribeMessage(
        { id: account.id, appId: account.appId, appSecret: account.appSecret, scope: 'miniprogram' },
        {
          openid,
          templateId: config.templateId,
          page: config.page ?? undefined,
          data: rendered,
          miniprogramState: config.miniprogramState,
        },
      );
      const logId = await recordSendLog({
        accountId: config.accountId,
        templateId: config.templateId,
        openid,
        page: config.page ?? null,
        data: rendered,
        status: 'success',
        errcode: null,
        errMsg: null,
        tenantId: ctx.tenantId,
      });
      await db
        .update(miniprogramSubscribeConsents)
        .set({
          remainingCount: sql`greatest(${miniprogramSubscribeConsents.remainingCount} - 1, 0)`,
          lastUsedAt: new Date(),
        })
        .where(
          and(
            eq(miniprogramSubscribeConsents.accountId, config.accountId),
            eq(miniprogramSubscribeConsents.openid, openid),
            eq(miniprogramSubscribeConsents.templateId, config.templateId),
            exactTenantCondition(miniprogramSubscribeConsents.tenantId, ctx.tenantId),
          ),
        );
      return { providerMsgId: String(logId) };
    } catch (err) {
      const message = err instanceof WechatApiError ? err.message : '调用微信接口失败，请检查网络或稍后重试';
      const errcode = err instanceof WechatApiError ? err.errcode : null;
      await recordSendLog({
        accountId: config.accountId,
        templateId: config.templateId,
        openid,
        page: config.page ?? null,
        data: rendered,
        status: 'failed',
        errcode,
        errMsg: message.slice(0, 500),
        tenantId: ctx.tenantId,
      });
      throw new Error(message);
    }
  },
};
