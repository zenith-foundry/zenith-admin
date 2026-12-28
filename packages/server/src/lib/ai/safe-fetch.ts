import { AsyncLocalStorage } from 'node:async_hooks';
import { getSafeOutboundDispatcher } from '../http-client';
import { assertSafeOutboundUrl } from '../outbound-url';

/**
 * Mastra / AI SDK 的模型请求不走 httpRequest，而是直接调用 globalThis.fetch。
 * 这里在 AI 调用作用域内接管 globalThis.fetch：请求前做 SSRF 校验，并把解析结果
 * 固定到带安全 lookup 的 undici dispatcher，同时禁止自动重定向（防重定向绕过）。
 * 未处于 AI 出站作用域时原样透传给原始 fetch，不影响其他模块。
 */
interface AiOutboundPolicy {
  allowlist: string[];
}

const policyStorage = new AsyncLocalStorage<AiOutboundPolicy>();
const SAFE_FETCH_MARKER = Symbol.for('zenith.aiSafeFetch');

type MarkedFetch = typeof fetch & { [SAFE_FETCH_MARKER]?: boolean };

function isRequest(input: RequestInfo | URL): input is Request {
  return typeof Request !== 'undefined' && input instanceof Request;
}

function resolveFetchUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return isRequest(input) ? input.url : String(input);
}

export function ensureAiSafeFetchInstalled(): void {
  const current = globalThis.fetch as MarkedFetch;
  if (current[SAFE_FETCH_MARKER]) return;
  const nativeFetch = current.bind(globalThis);
  const wrapped = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const policy = policyStorage.getStore();
    if (!policy) return nativeFetch(input, init);
    // 已由 httpRequest 注入安全 dispatcher 的请求不再重复包装（例如 AI 工具内的 HTTP 调用）
    if (init && (init as RequestInit & { dispatcher?: unknown }).dispatcher) return nativeFetch(input, init);
    await assertSafeOutboundUrl(resolveFetchUrl(input), policy.allowlist);
    const dispatcher = getSafeOutboundDispatcher(policy.allowlist);
    const extra = { dispatcher };
    return nativeFetch(input, { ...init, redirect: 'error', ...extra });
  }) as MarkedFetch;
  wrapped[SAFE_FETCH_MARKER] = true;
  globalThis.fetch = wrapped;
}

/** 在指定 AI 出站策略内执行同步或异步逻辑；allowlist 为空数组表示禁止访问私网/回环/保留地址。 */
export function runWithAiOutboundPolicy<T>(allowlist: readonly string[], fn: () => T): T {
  ensureAiSafeFetchInstalled();
  return policyStorage.run({ allowlist: [...allowlist] }, fn);
}
