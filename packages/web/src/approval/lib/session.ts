import { ACCOUNT_SWITCH_BROADCAST_KEY, REFRESH_TOKEN_KEY, TOKEN_KEY } from '@zenith/shared/core';
import type { AuthTokens } from '@zenith/shared/identity';
import { scopedStorageKey } from '@/utils/storage';
import {
  clearAccessToken,
  clearStoredRefreshToken,
  getAccessToken,
  hasSessionHint,
  isElectronAuthTransport,
  setAccessToken,
  setStoredRefreshToken,
} from '@/utils/auth-session';
import { approvalQueryClient } from './query-client';

const listeners = new Set<() => void>();
let generation = 0;
const SESSION_HINT_KEY = `zenith_session_hint:${TOKEN_KEY}`;

/** JWT claims only partition local state; /me remains the authenticated identity authority. */
export function approvalSessionIdentity(token: string | null = getAccessToken(TOKEN_KEY)): string {
  if (!token) return 'anonymous';
  try {
    const encoded = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const p = JSON.parse(atob(encoded)) as Record<string, unknown>;
    return JSON.stringify([p.userId, p.tenantId, p.viewingTenantId, p.impersonation]);
  } catch {
    return token;
  }
}

export function approvalSessionScope(): string {
  return `${generation}:${approvalSessionIdentity()}`;
}

export interface ApprovalAuthSnapshot {
  authenticated: boolean;
  scope: string;
}

/** 路由守卫读取的同步会话快照，与内存会话 / Cookie 启动标记保持一致。 */
export function getApprovalAuthSnapshot(): ApprovalAuthSnapshot {
  return {
    authenticated: Boolean(getAccessToken(TOKEN_KEY)) || hasSessionHint(TOKEN_KEY),
    scope: approvalSessionScope(),
  };
}

function reset() {
  generation++;
  void approvalQueryClient.cancelQueries();
  approvalQueryClient.clear();
  for (const listener of listeners) listener();
}

export function activateApprovalSession(token: AuthTokens): void {
  setAccessToken(TOKEN_KEY, token.accessToken);
  if (isElectronAuthTransport() && token.refreshToken) {
    setStoredRefreshToken(REFRESH_TOKEN_KEY, token.refreshToken);
  }
  reset();
}

export function clearApprovalSession(): void {
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const name = localStorage.key(i);
    if (name?.startsWith('approval-recovery:')) localStorage.removeItem(name);
  }
  clearAccessToken(TOKEN_KEY);
  if (isElectronAuthTransport()) clearStoredRefreshToken(REFRESH_TOKEN_KEY);
  reset();
}

export function subscribeApprovalSession(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (
      event.key === scopedStorageKey(ACCOUNT_SWITCH_BROADCAST_KEY) ||
      event.key === scopedStorageKey(SESSION_HINT_KEY)
    ) {
      reset();
    }
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

/** Only in-app hash routes may be restored after authentication. */
export function approvalReturnTo(value: unknown): string {
  if (value === '/statistics') return value;
  return typeof value === 'string' && /^\/(?:$|(?:detail|draft|launch)(?:\/[1-9]\d*){0,2}(?:\?.*)?$)/.test(value)
    ? value
    : '/';
}
