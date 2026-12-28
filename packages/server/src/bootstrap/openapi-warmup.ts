/**
 * OpenAPI 文档预热编排：应用就绪后启动 worker 线程生成文档并回填进程内缓存。
 *
 * - worker 加载应用并生成文档，避免与启动阶段争用 CPU
 * - 预热期间请求 /api/openapi.json 会异步等待在途 Promise，绝不回退到请求线程同步生成
 * - worker 失败（如运行时不支持 TS worker）时记录告警，文档请求返回 503 + Retry-After
 * - worker 已 unref：优雅停机不会被预热拖住
 */
import { Worker } from 'node:worker_threads';
import { config } from '../config';
import logger from '../lib/logger';
import {
  productionOpenApiDocCache,
  setCachedOpenApiDoc,
  getCachedOpenApiDoc,
  type CachedOpenApiDoc,
} from '../lib/openapi-doc-cache';

export function warmupOpenApiDoc(): void {
  // 文档端点公开且尚未生成时才启动线程。
  if (!config.openApiPublic || getCachedOpenApiDoc()) return;
  // dev（tsx）运行 .ts，编译产物运行 .js；worker 线程继承 execArgv（含 tsx loader）
  const ext = import.meta.url.endsWith('.ts') ? '.ts' : '.js';
  const workerUrl = new URL(`./openapi-warmup-worker${ext}`, import.meta.url);
  let worker: Worker;
  const startedAt = Date.now();
  try {
    worker = new Worker(workerUrl);
  } catch (err) {
    logger.warn('[openapi] 预热 worker 启动失败，文档请求暂返回 503', err);
    return;
  }
  const pending = new Promise<CachedOpenApiDoc | null>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve(getCachedOpenApiDoc());
    };
    worker.once('message', ({ json, gzip }: { json: string; gzip: Uint8Array }) => {
      if (!getCachedOpenApiDoc()) setCachedOpenApiDoc(json, gzip);
      logger.info(
        `[openapi] 文档预热完成（${Date.now() - startedAt}ms, 原文 ${Math.round(json.length / 1024)}kB / gzip ${Math.round(gzip.byteLength / 1024)}kB）`,
      );
      finish();
    });
    worker.once('error', (err) => {
      logger.warn('[openapi] 预热 worker 执行失败，文档请求暂返回 503', err);
      finish();
    });
    worker.once('exit', (code) => {
      if (!settled && code !== 0) logger.warn(`[openapi] 预热 worker 异常退出（code=${code}），文档请求暂返回 503`);
      finish();
    });
  });
  productionOpenApiDocCache.setPending(pending);
  worker.unref();
}
