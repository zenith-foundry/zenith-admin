import { expect, it } from 'vitest';
import { syncMiniprogramStatsSchema } from './validation';

it('normalizes legacy dates and validates the calendar range', () => {
  expect(syncMiniprogramStatsSchema.parse({ accountId: 1, startDate: '20261201', endDate: '2026-12-07' })).toEqual({
    accountId: 1,
    startDate: '2026-12-01',
    endDate: '2026-12-07',
  });
  expect(
    syncMiniprogramStatsSchema.safeParse({ accountId: 1, startDate: '20260230', endDate: '20260301' }).success,
  ).toBe(false);
  expect(
    syncMiniprogramStatsSchema.safeParse({ accountId: 1, startDate: '2026-12-02', endDate: '20261201' }).success,
  ).toBe(false);
});
