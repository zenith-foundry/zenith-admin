import { InfiniteQueryObserver, QueryClient } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { approvalListQueryOptions } from './queries';

const api = vi.hoisted(() => vi.fn());
vi.mock('@/lib/contract-query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/contract-query')>()),
  api,
}));

it.each([
  { pages: 1, polling: [] },
  { pages: 5, polling: [] },
  { pages: 20, polling: [] },
])('待办载入 $pages 页时定时刷新请求 $polling，手动刷新保留全部分页', async ({ pages, polling }) => {
  const client = new QueryClient();
  const calls: number[] = [];
  api.mockImplementation((_op, input: { query: { page: number } }) => {
    const { page } = input.query;
    calls.push(page);
    return Promise.resolve({
      total: 500,
      list: Array.from({ length: 20 }, (_, index) => ({ id: (page - 1) * 20 + index + 1 })),
    });
  });
  try {
    const options = approvalListQueryOptions('pending');
    const expected = Array.from({ length: pages }, (_, index) => index + 1);
    await client.fetchInfiniteQuery({ ...options, pages });
    expect(calls).toEqual(expected);

    calls.length = 0;
    const observer = new InfiniteQueryObserver(client, options);
    const interval = options.refetchInterval;
    if (typeof interval === 'function' && interval(observer.getCurrentQuery()))
      await client.fetchInfiniteQuery(options);
    expect(calls).toEqual(polling);
    expect(client.getQueryData(options.queryKey)?.pages).toHaveLength(pages);

    calls.length = 0;
    await client.invalidateQueries({ queryKey: options.queryKey, refetchType: 'none' });
    await client.fetchInfiniteQuery(options);
    expect(calls).toEqual(expected);
  } finally {
    client.clear();
  }
});
