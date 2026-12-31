import { describe, expect, it, vi } from 'vitest';
import {
  attemptChunkReload,
  CHUNK_RELOAD_COOLDOWN_MS,
  isChunkLoadError,
  type ChunkReloadAttemptOptions,
} from './chunk-reload';

function createMemoryStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem(key: string) {
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
  };
}

function chunkError(message = 'Failed to fetch dynamically imported module: /assets/home-old.js') {
  return new TypeError(message);
}

describe('isChunkLoadError', () => {
  it.each([
    'Failed to fetch dynamically imported module: http://localhost/assets/a.js',
    'error loading dynamically imported module',
    'Importing a module script failed.',
    'Unable to preload CSS for /assets/a.css',
  ])('识别动态模块加载失败：%s', (message) => {
    expect(isChunkLoadError(new Error(message))).toBe(true);
    expect(isChunkLoadError(message)).toBe(true);
  });

  it('识别 ChunkLoadError 名称', () => {
    const error = new Error('anything');
    error.name = 'ChunkLoadError';
    expect(isChunkLoadError(error)).toBe(true);
  });

  it.each([new Error('普通运行时错误'), null, undefined, '', 404, {}])('忽略非 chunk 错误：%s', (error) => {
    expect(isChunkLoadError(error)).toBe(false);
  });
});

describe('attemptChunkReload', () => {
  const now = 1_800_000_000_000;

  function options(overrides: Partial<ChunkReloadAttemptOptions> = {}) {
    const storage = createMemoryStorage();
    const reload = vi.fn();
    return {
      storage,
      reload,
      values: {
        entry: 'admin',
        storage,
        now,
        online: true,
        reload,
        ...overrides,
      } satisfies ChunkReloadAttemptOptions,
    };
  }

  it('首次 chunk 错误写入时间戳并整页刷新', () => {
    const { storage, reload, values } = options();
    expect(attemptChunkReload(chunkError(), values)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(storage.getItem('chunk-reload:admin')).toBe(String(now));
  });

  it('冷却期内同一入口不重复刷新，冷却结束后允许再次恢复', () => {
    const { storage, reload, values } = options();
    expect(attemptChunkReload(chunkError(), values)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);

    expect(attemptChunkReload(chunkError(), values)).toBe(false);
    expect(attemptChunkReload(chunkError(), { ...values, now: now + CHUNK_RELOAD_COOLDOWN_MS - 1 })).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);

    expect(attemptChunkReload(chunkError(), { ...values, now: now + CHUNK_RELOAD_COOLDOWN_MS })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
    expect(storage.getItem('chunk-reload:admin')).toBe(String(now + CHUNK_RELOAD_COOLDOWN_MS));
  });

  it('不同入口使用独立冷却记录', () => {
    const storage = createMemoryStorage();
    const reload = vi.fn();
    const base = { storage, reload, now, online: true };
    expect(attemptChunkReload(chunkError(), { ...base, entry: 'admin' })).toBe(true);
    expect(attemptChunkReload(chunkError(), { ...base, entry: 'member' })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('非 chunk 错误不刷新', () => {
    const { reload, values } = options();
    expect(attemptChunkReload(new Error('boom'), values)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it('离线时不自动刷新', () => {
    const { storage, reload, values } = options({ online: false });
    expect(attemptChunkReload(chunkError(), values)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    expect(storage.data.size).toBe(0);
  });

  it('sessionStorage 不可用或读写抛错时放弃自动刷新', () => {
    const first = options({ storage: null });
    expect(attemptChunkReload(chunkError(), first.values)).toBe(false);
    expect(first.reload).not.toHaveBeenCalled();

    const throwingStorage = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    const second = options({ storage: throwingStorage });
    expect(attemptChunkReload(chunkError(), second.values)).toBe(false);
    expect(second.reload).not.toHaveBeenCalled();
  });
});
