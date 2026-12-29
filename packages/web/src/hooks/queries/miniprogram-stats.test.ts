import { QueryObserver } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { miniprogramStatsContract } from '@zenith/shared/miniprogram';
import { createTestQueryClient } from '@/test-utils/query-harness';
import { contractKey } from '@/lib/contract-query';
import { invalidateAfterMiniprogramStatsSync } from './miniprogram-stats';

it('refreshes only the active stats query of the synced account', async () => {
  const client = createTestQueryClient();
  const first = {
    queryKey: contractKey(miniprogramStatsContract.latest, { query: { accountId: 1 } }),
    queryFn: vi.fn(async () => 1),
    staleTime: Infinity,
  };
  const second = {
    ...first,
    queryKey: contractKey(miniprogramStatsContract.latest, { query: { accountId: 2 } }),
    queryFn: vi.fn(async () => 2),
  };
  await Promise.all([client.fetchQuery(first), client.fetchQuery(second)]);
  const stopFirst = new QueryObserver(client, first).subscribe(() => undefined);
  const stopSecond = new QueryObserver(client, second).subscribe(() => undefined);
  try {
    first.queryFn.mockResolvedValue(3);
    await invalidateAfterMiniprogramStatsSync(client, 1);
    expect(first.queryFn).toHaveBeenCalledTimes(2);
    expect(client.getQueryData(first.queryKey)).toBe(3);
    expect(second.queryFn).toHaveBeenCalledTimes(1);
    expect(client.getQueryState(second.queryKey)?.isInvalidated).toBe(false);
  } finally {
    stopFirst();
    stopSecond();
    client.clear();
  }
});
