import { timingSafeEqual } from 'node:crypto';

/**
 * /metrics 鉴权判断（api 端口与纯 worker 探针端口共用，口径一致）。
 * 未配置 METRICS_TOKEN 时 fail-closed 拒绝访问；配置后要求
 * `Authorization: Bearer <token>`，恒定时间比较避免时序信息泄漏。
 */
export function isMetricsRequestAuthorized(authorization: string | undefined, token: string): boolean {
  if (!token) return false;
  const provided = Buffer.from(authorization ?? '');
  const expected = Buffer.from(`Bearer ${token}`);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}
