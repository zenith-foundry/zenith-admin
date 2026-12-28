import { MEMBER_TOKEN_KEY, REFRESH_TOKEN_KEY, TOKEN_KEY } from '@zenith/shared/core';
import { authContract } from '@zenith/shared/identity';
import { apiRaw } from '@/lib/contract-query';
import { clearParkedAccounts, listParkedAccounts } from '@/lib/account-store';
import {
  clearAccessToken,
  clearAllStoredRefreshTokens,
  clearStoredRefreshToken,
  getStoredRefreshToken,
  isElectronAuthTransport,
} from '@/utils/auth-session';

/** 清理当前浏览器中的全部 Zenith 登录态（含停靠账号），并通知服务端注销会话 */
export async function logoutBrowserAccounts(): Promise<void> {
  const parked = listParkedAccounts();
  const electron = isElectronAuthTransport();
  const calls: Promise<unknown>[] = parked.map((account) => {
    const refreshToken = electron ? getStoredRefreshToken(REFRESH_TOKEN_KEY, account.userId) : null;
    return apiRaw(
      authContract.logoutByRefresh,
      electron
        ? { body: { ...(refreshToken ? { refreshToken } : {}), userId: account.userId } }
        : { body: { userId: account.userId } },
      { silent: true, skipAuth: true },
    );
  });
  if (electron) {
    const active = getStoredRefreshToken(REFRESH_TOKEN_KEY);
    if (active) {
      calls.push(
        apiRaw(authContract.logoutByRefresh, { body: { refreshToken: active } }, { silent: true, skipAuth: true }),
      );
    }
  } else {
    // 活跃会话 Cookie 可能仍存在；服务端据 Cookie 注销会话并清除 Cookie
    calls.push(apiRaw(authContract.logoutByRefresh, { body: {} }, { silent: true, skipAuth: true }));
  }
  await Promise.allSettled(calls);
  clearAccessToken(TOKEN_KEY);
  clearAccessToken(MEMBER_TOKEN_KEY);
  if (electron) {
    clearStoredRefreshToken(REFRESH_TOKEN_KEY);
    clearAllStoredRefreshTokens(REFRESH_TOKEN_KEY);
  }
  clearParkedAccounts();
}
