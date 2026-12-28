/**
 * OpenAPI 文档进程内缓存。
 *
 * 全量文档生成是 ~10s 的同步 CPU 工作（300+ 路由的 zod → JSON Schema 转换，
 * 产物 ~4.5MB），每请求重建会卡死事件循环并拖垮全部并发请求。路由集在启动后
 * 不再变化，因此生成一次即可永久复用；`servers[].url` 使用相对地址 `/`
 * （按 OpenAPI 规范相对文档 URL 解析），文档完全静态化。
 *
 * 缓存同时保存 gzip 预压缩字节（4.5MB → ~260kB）：命中请求直接吐字节，
 * 跳过每请求的大体积压缩。预热由 bootstrap/openapi-warmup.ts 在应用就绪后
 * 经 worker 线程完成（主线程零阻塞）；预热完成前的请求等待该在途 Promise
 *（不阻塞事件循环），未启动或超时/失败时返回可重试状态。
 */
import { gzipSync } from 'node:zlib';

export interface CachedOpenApiDoc {
  json: string;
  gzip: Uint8Array;
}

export const OPENAPI_DOC_WAIT_TIMEOUT_MS = 20_000;

export interface OpenApiDocCache {
  get(): CachedOpenApiDoc | null;
  set(json: string, gzip?: Uint8Array): void;
  /** 登记预热中的构建 Promise；结算后自动清理引用 */
  setPending(promise: Promise<CachedOpenApiDoc | null>): void;
  /** 等待在途预热（不执行同步构建设置上限，超时返回 null） */
  waitForReady(timeoutMs?: number): Promise<CachedOpenApiDoc | null>;
}

export function createOpenApiDocCache(): OpenApiDocCache {
  let cached: CachedOpenApiDoc | null = null;
  let pending: Promise<CachedOpenApiDoc | null> | null = null;
  return {
    get: (): CachedOpenApiDoc | null => cached,
    set: (json: string, gzip?: Uint8Array): void => {
      cached = { json, gzip: gzip ?? gzipSync(json) };
    },
    setPending: (promise: Promise<CachedOpenApiDoc | null>): void => {
      pending = promise;
      void promise.then(
        () => {
          if (pending === promise) pending = null;
        },
        () => {
          if (pending === promise) pending = null;
        },
      );
    },
    waitForReady: async (timeoutMs = OPENAPI_DOC_WAIT_TIMEOUT_MS): Promise<CachedOpenApiDoc | null> => {
      if (cached) return cached;
      if (!pending) return null;
      const current = pending;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          current.then((doc) => doc ?? (cached as CachedOpenApiDoc | null)),
          new Promise<null>((resolve) => {
            timer = setTimeout(() => resolve(null), timeoutMs);
            timer.unref?.();
          }),
        ]);
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
    },
  };
}

/** Production app and its warmup worker share this cache; partial apps get their own cache. */
export const productionOpenApiDocCache = createOpenApiDocCache();

export function getCachedOpenApiDoc(): CachedOpenApiDoc | null {
  return productionOpenApiDocCache.get();
}

/** 写入缓存；未提供预压缩字节时同步压缩一次（仅预热 worker / 测试种子路径） */
export function setCachedOpenApiDoc(json: string, gzip?: Uint8Array): void {
  productionOpenApiDocCache.set(json, gzip);
}
