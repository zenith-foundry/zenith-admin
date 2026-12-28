import { ACCOUNT_SWITCH_BROADCAST_KEY, ACCOUNTS_STORE_KEY, MAX_STORED_ACCOUNTS } from '@zenith/shared/core';

/**
 * 账号切换器的停靠账号仓库（localStorage，本模块是唯一读写方）。
 *
 * 设计约定：
 * - 浏览器活跃会话的 refresh token 只存在 HttpOnly Cookie，停靠账号 token 只存在服务端下发的
 *   HttpOnly 停靠 Cookie；localStorage 仅保存头像/昵称等非敏感展示信息。
 * - Electron 客户端使用主进程 safeStorage 保存 refresh token，不经 localStorage。
 * - 旧版本遗留的 refreshToken 字段在读取时自动剔除并写回，避免继续残留长期凭证。
 */
export interface StoredAccount {
  userId: number;
  username: string;
  nickname: string;
  avatar?: string;
  tenantName?: string | null;
  /** @deprecated 旧版本字段，仅用于兼容读取，不再写入 */
  refreshToken?: string;
  /** 最近一次作为活跃账号的时间（epoch ms），用于排序与淘汰 */
  lastUsedAt: number;
}

function toStoredAccount(value: unknown): StoredAccount | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (
    typeof v.userId !== 'number' ||
    typeof v.username !== 'string' ||
    typeof v.nickname !== 'string' ||
    typeof v.lastUsedAt !== 'number'
  ) {
    return null;
  }
  return {
    userId: v.userId,
    username: v.username,
    nickname: v.nickname,
    ...(typeof v.avatar === 'string' ? { avatar: v.avatar } : {}),
    ...(typeof v.tenantName === 'string' || v.tenantName === null ? { tenantName: v.tenantName } : {}),
    lastUsedAt: v.lastUsedAt,
  };
}

function readAll(): StoredAccount[] {
  try {
    const raw = localStorage.getItem(ACCOUNTS_STORE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const hadLegacyToken = parsed.some((item) => typeof item === 'object' && item !== null && 'refreshToken' in item);
    const accounts = parsed.map(toStoredAccount).filter((item): item is StoredAccount => item !== null);
    if (hadLegacyToken) writeAll(accounts);
    return accounts;
  } catch {
    return [];
  }
}

function writeAll(accounts: StoredAccount[]): void {
  if (accounts.length === 0) {
    localStorage.removeItem(ACCOUNTS_STORE_KEY);
    return;
  }
  localStorage.setItem(ACCOUNTS_STORE_KEY, JSON.stringify(accounts));
}

/** 列出全部停靠账号（按最近使用倒序） */
export function listParkedAccounts(): StoredAccount[] {
  return readAll().sort((a, b) => b.lastUsedAt - a.lastUsedAt);
}

/** 查看指定停靠账号，不存在返回 null */
export function getParkedAccount(userId: number): StoredAccount | null {
  return readAll().find((a) => a.userId === userId) ?? null;
}

/** 停靠一个账号（按 userId 去重，超出容量时淘汰最久未用的） */
export function parkAccount(account: StoredAccount): void {
  const rest = readAll().filter((a) => a.userId !== account.userId);
  const next = [account, ...rest].sort((a, b) => b.lastUsedAt - a.lastUsedAt);
  writeAll(next.slice(0, MAX_STORED_ACCOUNTS - 1));
}

/** 取出并移除指定停靠账号 */
export function takeParkedAccount(userId: number): StoredAccount | null {
  const all = readAll();
  const found = all.find((a) => a.userId === userId) ?? null;
  if (found) writeAll(all.filter((a) => a.userId !== userId));
  return found;
}

export function removeParkedAccount(userId: number): void {
  const all = readAll();
  const next = all.filter((a) => a.userId !== userId);
  if (next.length !== all.length) writeAll(next);
}

/** 清空全部停靠账号 */
export function clearParkedAccounts(): void {
  localStorage.removeItem(ACCOUNTS_STORE_KEY);
}

/**
 * 账号切换成功后，广播给其他标签页（它们会整页重载，从 HttpOnly Cookie 重新取当前账号）。
 */
export function broadcastSwitchAndReload(): void {
  try {
    localStorage.setItem(ACCOUNT_SWITCH_BROADCAST_KEY, String(Date.now()));
  } catch {
    /* 广播失败不阻断流程 */
  }
  if (import.meta.env.VITE_ELECTRON === 'true') {
    globalThis.location.hash = '#/';
    globalThis.location.reload();
  } else {
    globalThis.location.assign(import.meta.env.BASE_URL || '/');
  }
}

/** 其他标签页切换账号后，本页重载以同步新的内存 access token。 */
export function reloadForExternalAccountSwitch(): void {
  globalThis.location.reload();
}
