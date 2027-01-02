import { QueryObserver } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { miniprogramSubscribeSendContract } from '@zenith/shared/miniprogram';
import { createTestQueryClient } from '@/test-utils/query-harness';
import { contractKey } from '@/lib/contract-query';
import { invalidateMiniprogramSubscribeSends } from './miniprogram-subscribe';

it('refreshes active subscribe send list queries after a send failure', async () => {
  const client = createTestQueryClient();
  const first = {
    queryKey: contractKey(miniprogramSubscribeSendContract.list, {
      query: { accountId: 1, page: 1, pageSize: 10 },
    }),
    queryFn: vi.fn(async () => ({ list: [], total: 0, page: 1, pageSize: 10 })),
    staleTime: Infinity,
  };
  const second = {
    ...first,
    queryKey: contractKey(miniprogramSubscribeSendContract.list, {
      query: { accountId: 2, page: 1, pageSize: 10 },
    }),
    queryFn: vi.fn(async () => ({ list: [], total: 0, page: 1, pageSize: 10 })),
  };
  await Promise.all([client.fetchQuery(first), client.fetchQuery(second)]);
  const stopFirst = new QueryObserver(client, first).subscribe(() => undefined);
  const stopSecond = new QueryObserver(client, second).subscribe(() => undefined);
  try {
    await invalidateMiniprogramSubscribeSends(client);
    expect(first.queryFn).toHaveBeenCalledTimes(2);
    expect(second.queryFn).toHaveBeenCalledTimes(2);
  } finally {
    stopFirst();
    stopSecond();
    client.clear();
  }
});
