import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { config } from '../../config';

const port = process.env.CACHE_WINDOW_TEST_REDIS_PORT;
const integration =
  port && config.redis.host === '127.0.0.1' && Number(port) === config.redis.port ? describe : describe.skip;

integration('cache windows on disposable Redis', () => {
  let redis: typeof import('../../lib/redis').default;
  let cache: typeof import('./cache.service');
  beforeAll(async () => {
    vi.doUnmock('../../lib/redis');
    redis = (await import('../../lib/redis')).default;
    cache = await import('./cache.service');
  });
  afterAll(() => redis?.disconnect());

  it('walks a segment by cursor with literal filters and bounded value previews', async () => {
    const segment = `perf-window-[${process.pid}]`;
    const keys = Array.from({ length: 120 }, (_, index) => `${config.redis.keyPrefix}${segment}:${index}:sample`);
    try {
      const pipe = redis.pipeline();
      for (const key of keys) pipe.set(key, '内容'.repeat(512));
      await pipe.exec();
      const counts = await cache.getCacheCategories();
      expect(counts.find((row) => row.segment === segment)?.count).toBe(keys.length);
      const found = new Set<string>();
      let cursor: string | undefined;
      do {
        const result = await cache.getCacheList({ segment, keyword: '[', cursor });
        for (const item of result.list) {
          expect(item.segment).toBe(segment);
          expect(item.size).toBe(3072);
          expect(item.value?.length).toBeLessThanOrEqual(201);
          found.add(item.key);
        }
        cursor = result.nextCursor ?? undefined;
      } while (cursor !== undefined);
      expect(found).toEqual(new Set(keys));
    } finally {
      await redis.del(...keys);
    }
  });
});
