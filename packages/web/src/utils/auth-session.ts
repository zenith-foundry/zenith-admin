import { MEMBER_REFRESH_TOKEN_KEY, MEMBER_TOKEN_KEY, REFRESH_TOKEN_KEY, TOKEN_KEY } from '@zenith/shared/core';

/**
 * Web 会话：access token 只保存在内存，refresh token 仅由服务端 HttpOnly Cookie 持有。
 * Electron 本地壳无法共享站点 Cookie，refresh token 经 preload 交给主进程 safeStorage 保管，
 * 渲染进程只通过受控 bridge 读取用于 body 传输。
 */

const accessTokens = new Map<string, string>();
const HINT_PREFIX = 'zenith_session_hint:';
const LEGACY_TOKEN_KEYS = [TOKEN_KEY, REFRESH_TOKEN_KEY, MEMBER_TOKEN_KEY, MEMBER_REFRESH_TOKEN_KEY] as const;

function hintKey(tokenKey: string): string {
  return `${HINT_PREFIX}${tokenKey}`;
}

function safeLocalStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** 清理旧版本遗留的 token 键，避免升级后继续在 localStorage 残留长期凭证。 */
export function purgeLegacyStoredTokens(): void {
  const storage = safeLocalStorage();
  if (!storage) return;
  for (const key of LEGACY_TOKEN_KEYS) storage.removeItem(key);
}

purgeLegacyStoredTokens();

export function getAccessToken(tokenKey: string): string | null {
  return accessTokens.get(tokenKey) ?? null;
}

export function setAccessToken(tokenKey: string, token: string): void {
  accessTokens.set(tokenKey, token);
  safeLocalStorage()?.setItem(hintKey(tokenKey), '1');
}

export function clearAccessToken(tokenKey: string, options: { clearHint?: boolean } = {}): void {
  accessTokens.delete(tokenKey);
  if (options.clearHint !== false) safeLocalStorage()?.removeItem(hintKey(tokenKey));
}

export function hasSessionHint(tokenKey: string): boolean {
  return safeLocalStorage()?.getItem(hintKey(tokenKey)) === '1';
}

export function setSessionHint(tokenKey: string, present: boolean): void {
  const storage = safeLocalStorage();
  if (!storage) return;
  if (present) storage.setItem(hintKey(tokenKey), '1');
  else storage.removeItem(hintKey(tokenKey));
}

type ElectronSecureStore = {
  get: (key: string) => string | null;
  set: (key: string, value: string) => void;
  remove: (key: string) => void;
  clearPrefix?: (prefix: string) => void;
};

function electronSecureStore(): ElectronSecureStore | null {
  if (typeof window === 'undefined') return null;
  const api = window.electronAPI;
  if (!api?.isElectron || !api.secureStore) return null;
  return api.secureStore;
}

export function isElectronAuthTransport(): boolean {
  if (typeof window !== 'undefined' && window.electronAPI?.isElectron) return true;
  return import.meta.env.VITE_ELECTRON === 'true';
}

function storedRefreshKey(refreshKey: string, ownerUserId?: number): string {
  return ownerUserId === undefined ? `${refreshKey}:active` : `${refreshKey}:parked:${ownerUserId}`;
}

export function getStoredRefreshToken(refreshKey: string, ownerUserId?: number): string | null {
  const store = electronSecureStore();
  if (!store) return null;
  try {
    return store.get(storedRefreshKey(refreshKey, ownerUserId)) ?? null;
  } catch {
    return null;
  }
}

export function setStoredRefreshToken(refreshKey: string, token: string, ownerUserId?: number): void {
  const store = electronSecureStore();
  if (!store) return;
  try {
    store.set(storedRefreshKey(refreshKey, ownerUserId), token);
  } catch {
    /* 主进程不可用时静默降级为仅当前内存会话 */
  }
}

export function clearStoredRefreshToken(refreshKey: string, ownerUserId?: number): void {
  const store = electronSecureStore();
  if (!store) return;
  try {
    store.remove(storedRefreshKey(refreshKey, ownerUserId));
  } catch {
    /* ignore */
  }
}

export function clearAllStoredRefreshTokens(refreshKey: string): void {
  const store = electronSecureStore();
  if (!store) return;
  try {
    store.clearPrefix?.(`${refreshKey}:`);
  } catch {
    /* ignore */
  }
}

export function storeAccessTokenFromLogin(
  tokenKey: string,
  refreshKey: string,
  token: { accessToken: string; refreshToken?: string },
): void {
  setAccessToken(tokenKey, token.accessToken);
  if (isElectronAuthTransport() && token.refreshToken) setStoredRefreshToken(refreshKey, token.refreshToken);
}

/** 将 Electron 活跃 refresh token 移入指定账号的停靠槽位；浏览器无操作。 */
export function parkStoredActiveRefreshToken(refreshKey: string, ownerUserId: number): void {
  const active = getStoredRefreshToken(refreshKey);
  if (!active) return;
  setStoredRefreshToken(refreshKey, active, ownerUserId);
  clearStoredRefreshToken(refreshKey);
}

/** 写入续签 / 切换账号后的内存 access token；Electron 同时更新安全存储中的 refresh token。 */
export function storeRotatedSessionToken(
  tokenKey: string,
  refreshKey: string,
  token: { accessToken: string; refreshToken?: string },
): void {
  if (isElectronAuthTransport()) {
    storeAccessTokenFromLogin(tokenKey, refreshKey, token);
  } else {
    setAccessToken(tokenKey, token.accessToken);
  }
}
