/**
 * 浏览器会话的 refresh token 只通过 HttpOnly Cookie 传输，避免长期凭证进入 JS / localStorage。
 * 非浏览器客户端（Electron 本地壳、脚本等）继续通过显式请求体携带 refresh token；
 * 只有请求体实际携带有效 refresh token 或显式声明 body 传输时，响应体才保留新 refresh token。
 */
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { verifyToken } from './jwt';

export type AuthRealm = 'admin' | 'member';

const COOKIE_NAMES: Record<AuthRealm, string> = {
  admin: 'zenith_rt',
  member: 'zenith_member_rt',
};
const COOKIE_PATHS: Record<AuthRealm, string> = {
  admin: '/api/auth',
  member: '/api/member/auth',
};
const PARKED_PREFIX = 'zenith_rt_parked_';
const REFRESH_COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

function isSecureRequest(c: Context): boolean {
  const forwarded = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  if (forwarded) return forwarded === 'https';
  try {
    return new URL(c.req.url).protocol === 'https:';
  } catch {
    return false;
  }
}

function cookieBase(c: Context, path: string) {
  return {
    path,
    httpOnly: true,
    secure: isSecureRequest(c),
    sameSite: 'Lax' as const,
    maxAge: REFRESH_COOKIE_MAX_AGE_SECONDS,
  };
}

export function getAuthRefreshToken(c: Context, realm: AuthRealm): string | undefined {
  return getCookie(c, COOKIE_NAMES[realm]);
}

export function setAuthRefreshCookie(c: Context, realm: AuthRealm, token: string): void {
  setCookie(c, COOKIE_NAMES[realm], token, cookieBase(c, COOKIE_PATHS[realm]));
}

export function clearAuthRefreshCookie(c: Context, realm: AuthRealm): void {
  deleteCookie(c, COOKIE_NAMES[realm], cookieBase(c, COOKIE_PATHS[realm]));
}

function parkedCookieName(userId: number): string {
  return `${PARKED_PREFIX}${userId}`;
}

export function getParkedRefreshToken(c: Context, userId: number): string | undefined {
  return getCookie(c, parkedCookieName(userId));
}

export function setParkedRefreshCookie(c: Context, userId: number, token: string): void {
  setCookie(c, parkedCookieName(userId), token, cookieBase(c, COOKIE_PATHS.admin));
}

export function clearParkedRefreshCookie(c: Context, userId: number): void {
  deleteCookie(c, parkedCookieName(userId), cookieBase(c, COOKIE_PATHS.admin));
}

export function clearAllParkedRefreshCookies(c: Context): void {
  const header = c.req.header('cookie') ?? '';
  for (const part of header.split(';')) {
    const name = part.split('=', 1)[0]?.trim();
    if (!name?.startsWith(PARKED_PREFIX)) continue;
    const userId = Number(name.slice(PARKED_PREFIX.length));
    if (Number.isInteger(userId) && userId > 0) clearParkedRefreshCookie(c, userId);
  }
}

/** 显式 body 传输（Electron 等非浏览器客户端） */
export function prefersBodyRefreshToken(c: Context): boolean {
  return c.req.header('x-zenith-auth-transport') === 'body';
}

export async function refreshTokenUserId(token: string): Promise<number | null> {
  try {
    const payload = await verifyToken<{ userId?: unknown; type?: unknown }>(token);
    if (
      payload.type === 'refresh' &&
      typeof payload.userId === 'number' &&
      Number.isInteger(payload.userId) &&
      payload.userId > 0
    ) {
      return payload.userId;
    }
  } catch {
    /* 过期或无效令牌不参与停靠 */
  }
  return null;
}

function extractRefreshToken(value: unknown, depth = 0): string | null {
  if (depth > 4 || !value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  if (typeof record.refreshToken === 'string' && record.refreshToken) return record.refreshToken;
  if (record.token && typeof record.token === 'object') {
    const token = record.token as Record<string, unknown>;
    if (typeof token.refreshToken === 'string' && token.refreshToken) return token.refreshToken;
  }
  if (record.loginResult && typeof record.loginResult === 'object') {
    return extractRefreshToken(record.loginResult, depth + 1);
  }
  return null;
}

/** 递归剔除认证结果对象里的 refreshToken 字段（含 token / loginResult 嵌套），不修改原对象。 */
function stripRefreshTokens<T>(value: T): T {
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => stripRefreshTokens(item)) as T;
  const record = value as Record<string, unknown>;
  let changed = false;
  const next: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(record)) {
    if (key === 'refreshToken') {
      changed = true;
      continue;
    }
    if (entry && typeof entry === 'object') {
      const stripped = stripRefreshTokens(entry);
      if (stripped !== entry) changed = true;
      next[key] = stripped;
    } else {
      next[key] = entry;
    }
  }
  return (changed ? next : value) as T;
}

/**
 * 将认证结果中的 refresh token 写入 Cookie，并在浏览器模式下从响应体剔除；
 * 显式使用 body 传输的客户端保留响应体中的新 refresh token。
 */
export function deliverAuthResult<T>(c: Context, realm: AuthRealm, result: T): T {
  const refreshToken = extractRefreshToken(result);
  if (!refreshToken) return result;
  // 显式 body 传输（Electron / 脚本）：refresh token 留在响应体，不写入浏览器 Cookie
  if (prefersBodyRefreshToken(c)) return result;
  setAuthRefreshCookie(c, realm, refreshToken);
  return stripRefreshTokens(result);
}

/**
 * 登录 / 注册 / MFA 完成 / 会话冲突确认等签发新会话的入口：
 * - 浏览器新增账号登录时，把当前活跃 Cookie 停靠到原账号槽位，再覆盖为新会话；
 * - 新登录账号若恰有遗留停靠 Cookie，顺带清除，避免切回时出现两条同账号会话。
 */
export async function deliverLoginResult<T>(c: Context, realm: AuthRealm, result: T): Promise<T> {
  const refreshToken = extractRefreshToken(result);
  if (!refreshToken) return result;
  if (realm === 'admin' && !prefersBodyRefreshToken(c)) {
    await parkCurrentRefreshCookie(c, realm);
    const userId = await refreshTokenUserId(refreshToken);
    if (userId) clearParkedRefreshCookie(c, userId);
  }
  return deliverAuthResult(c, realm, result);
}

/** 新增账号登录时把当前浏览器活跃会话放入对应账号的停靠 Cookie，再覆盖为新会话。 */
export async function parkCurrentRefreshCookie(c: Context, realm: AuthRealm): Promise<void> {
  if (realm !== 'admin') return;
  if (c.req.header('x-zenith-account-add') !== '1') return;
  const current = getAuthRefreshToken(c, realm);
  if (!current) return;
  const userId = await refreshTokenUserId(current);
  if (userId) setParkedRefreshCookie(c, userId, current);
}

/** 将当前活跃 Cookie 停靠到指定账号，随后清除活跃 Cookie（模拟登录切换身份前调用）。 */
export async function parkActiveRefreshCookie(c: Context, ownerUserId: number): Promise<boolean> {
  if (ownerUserId <= 0) return false;
  const current = getAuthRefreshToken(c, 'admin');
  if (!current) return false;
  const userId = await refreshTokenUserId(current);
  if (userId !== ownerUserId) return false;
  setParkedRefreshCookie(c, ownerUserId, current);
  clearAuthRefreshCookie(c, 'admin');
  return true;
}
