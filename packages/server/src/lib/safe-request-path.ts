import type { Context } from 'hono';
import { matchedRoutes } from 'hono/route';
import { isSensitiveKey, redactQueryString, redactSensitivePath } from './sanitize';

/** 额外按路径参数名识别凭证：与访问日志/查询脱敏中的凭据词表保持一致。 */
const EXTRA_SENSITIVE_PATH_PARAMS = new Set([
  'code',
  'otp',
  'pin',
  'signature',
  'sign',
  'key',
  'session',
  'sessionid',
  'ticket',
  'assertion',
  'samlresponse',
  'samlrequest',
]);

export function isSensitivePathParam(name: string): boolean {
  const lower = name.toLowerCase();
  return isSensitiveKey(name) || EXTRA_SENSITIVE_PATH_PARAMS.has(lower);
}

function endpointRoutePath(c: Context): string | undefined {
  return matchedRoutes(c)
    .filter((route) => route.method !== 'ALL' && !route.path.endsWith('*'))
    .at(-1)?.path;
}

/** Safe before authentication or handler execution; never retains raw path credentials. */
export function safeRequestPath(c: Context): string {
  return (endpointRoutePath(c) ?? '/api/[unmatched]').replace(/:([a-zA-Z0-9_]+)/g, '{$1}');
}

/**
 * 日志使用的路径：普通路由保留实际路径（保留 ID 可观测性）；路径参数名属于凭证时
 * 退回路由模板（如 `/api/ai/public/chat/{token}`）。未匹配的 `/api/*` 统一折叠，
 * 避免把任意凭证路径写入日志。
 */
export function maskedRequestPath(c: Context): string {
  const route = endpointRoutePath(c);
  if (!route) return redactSensitivePath(c.req.path);
  for (const match of route.matchAll(/:([^/]+)/g)) {
    if (isSensitivePathParam(match[1] ?? '')) {
      return route.replace(/:([a-zA-Z0-9_]+)/g, '{$1}');
    }
  }
  return c.req.path;
}

/** 日志使用的请求目标：路径按路由参数脱敏，查询串继续脱敏凭证与 PII。 */
export function safeRequestTarget(c: Context): string {
  const path = maskedRequestPath(c);
  const queryIndex = c.req.url.indexOf('?');
  const query = queryIndex >= 0 ? c.req.url.slice(queryIndex + 1) : '';
  return query ? `${path}?${redactQueryString(query)}` : path;
}

/** 带 origin 的日志/快照 URL（保留原有绝对 URL 形态）。 */
export function safeRequestUrl(c: Context): string {
  const target = safeRequestTarget(c);
  try {
    return `${new URL(c.req.url).origin}${target}`;
  } catch {
    return target;
  }
}
