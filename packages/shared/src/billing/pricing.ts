import type { BillingInterval } from './constants';

export interface BillingPriceSnapshot {
  amount: number;
  interval: BillingInterval;
}

export function periodAmount(
  basePrice: Pick<BillingPriceSnapshot, 'amount'>,
  seats: number,
  includedSeats: number,
  seatUnitAmount: number,
): number {
  const extraSeats = Math.max(0, seats - includedSeats);
  return basePrice.amount + extraSeats * seatUnitAmount;
}

export function addBillingInterval(base: Date, interval: BillingInterval): Date {
  const next = new Date(base);
  if (interval === 'year') next.setUTCFullYear(next.getUTCFullYear() + 1);
  else next.setUTCMonth(next.getUTCMonth() + 1);
  return next;
}

export interface ProrationInput {
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  now: Date;
  oldPeriodAmount: number;
  newPeriodAmount: number;
}

export interface ProrationQuote {
  remainingRatio: number;
  creditAmount: number;
  chargeAmount: number;
  netAmount: number;
}

/** Remaining-period proration in integer cents; remaining time is clamped to [0, period]. */
export function computeProration(input: ProrationInput): ProrationQuote {
  const total = Math.max(1, input.currentPeriodEnd.getTime() - input.currentPeriodStart.getTime());
  const remainingMs = Math.min(total, Math.max(0, input.currentPeriodEnd.getTime() - input.now.getTime()));
  const remainingRatio = remainingMs / total;
  const creditAmount = Math.round(input.oldPeriodAmount * remainingRatio);
  const chargeAmount = Math.round(input.newPeriodAmount * remainingRatio);
  return { remainingRatio, creditAmount, chargeAmount, netAmount: chargeAmount - creditAmount };
}
