import { and, eq, gt, isNull, or } from 'drizzle-orm';
import { PAYMENT_DEDUCT_METHODS, PAYMENT_METHOD_CHANNEL, PAYMENT_METHOD_LABELS } from '@zenith/shared/payment';
import type { MemberPaymentApplicationOption } from '@zenith/shared/member';
import { db } from '../../db';
import { memberCoupons } from '../../db/schema';
import { currentMember } from '../../lib/member-context';
import {
  effectiveCashierMethodsFromContext,
  loadPaymentCapabilityApps,
  loadPaymentCapabilityContext,
  resolveApplicationRouteFromContext,
} from '../payment/payment-cashier-capability.service';
import { evaluateEffectivePaymentOperation } from '../payment/payment-capability-evaluator';
import { calcDiscount } from '../payment/payment-coupon.service';

export async function quoteMemberRecharge(amount: number) {
  const { memberId } = currentMember();
  const now = new Date();
  const rows = await db
    .select({ id: memberCoupons.id, terms: memberCoupons.terms, validFrom: memberCoupons.validFrom })
    .from(memberCoupons)
    .where(
      and(
        eq(memberCoupons.memberId, memberId),
        eq(memberCoupons.status, 'unused'),
        or(isNull(memberCoupons.expireAt), gt(memberCoupons.expireAt, now)),
      ),
    );
  return rows.map(({ id, terms, validFrom }) => {
    const discount = calcDiscount(terms, amount);
    const reason =
      validFrom && validFrom > now
        ? '优惠券尚未生效'
        : amount < terms.threshold
          ? `充值需满 ${(terms.threshold / 100).toFixed(2)} 元`
          : discount <= 0
            ? '当前金额无优惠'
            : null;
    return { id, name: terms.name, discount: reason ? 0 : discount, reason };
  });
}

export async function listMemberPaymentOptions(): Promise<MemberPaymentApplicationOption[]> {
  const tenantId = currentMember().tenantId ?? null;
  const apps = await loadPaymentCapabilityApps(tenantId, { enabledOnly: true });
  if (apps.length === 0) return [];
  const context = await loadPaymentCapabilityContext(tenantId, apps);

  const options: MemberPaymentApplicationOption[] = [];
  for (const app of apps) {
    const cashierMethods = await effectiveCashierMethodsFromContext(context, {
      applicationId: app.id,
      currency: 'CNY',
    });
    const deductMethods: MemberPaymentApplicationOption['deductMethods'] = [];
    for (const method of PAYMENT_DEDUCT_METHODS) {
      try {
        const route = resolveApplicationRouteFromContext(context, app.id, PAYMENT_METHOD_CHANNEL[method]);
        const configRow = context.channelConfigs.get(route.channelConfigId);
        if (!configRow) continue;
        const { decision } = await evaluateEffectivePaymentOperation({
          configRow,
          operation: 'contract.sign',
          method,
          currency: 'CNY',
          methodConfigs: context.methodConfigs,
        });
        if (decision.supported) deductMethods.push({ method, label: PAYMENT_METHOD_LABELS[method] });
      } catch {
        // An application simply omits methods for channels it does not bind.
      }
    }
    if (cashierMethods.length === 0 && deductMethods.length === 0) continue;
    options.push({
      id: app.id,
      name: app.name,
      cashierMethods: cashierMethods.map(({ method, label, icon }) => ({ method, label, icon })),
      deductMethods,
    });
  }
  return options;
}
