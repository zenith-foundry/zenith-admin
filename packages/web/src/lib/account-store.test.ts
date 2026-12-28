import { beforeEach, describe, expect, it } from 'vitest';
import { ACCOUNTS_STORE_KEY, MAX_STORED_ACCOUNTS } from '@zenith/shared/core';
import {
  clearParkedAccounts,
  getParkedAccount,
  listParkedAccounts,
  parkAccount,
  removeParkedAccount,
  takeParkedAccount,
  type StoredAccount,
} from './account-store';

function makeAccount(overrides: Partial<StoredAccount> = {}): StoredAccount {
  return {
    userId: 1,
    username: 'admin',
    nickname: '管理员',
    lastUsedAt: 1000,
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
});

describe('account-store', () => {
  it('parks and lists accounts sorted by lastUsedAt desc', () => {
    parkAccount(makeAccount({ userId: 1, lastUsedAt: 100 }));
    parkAccount(makeAccount({ userId: 2, username: 'lisi', nickname: '李四', lastUsedAt: 300 }));
    parkAccount(makeAccount({ userId: 3, username: 'wangwu', nickname: '王五', lastUsedAt: 200 }));

    expect(listParkedAccounts().map((a) => a.userId)).toEqual([2, 3, 1]);
  });

  it('deduplicates by userId keeping the latest snapshot', () => {
    parkAccount(makeAccount({ nickname: '旧昵称', lastUsedAt: 100 }));
    parkAccount(makeAccount({ nickname: '新昵称', lastUsedAt: 200 }));

    const list = listParkedAccounts();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ nickname: '新昵称', lastUsedAt: 200 });
  });

  it('evicts the least recently used account beyond the cap (active slot reserved)', () => {
    const capacity = MAX_STORED_ACCOUNTS - 1;
    for (let i = 1; i <= capacity + 1; i++) {
      parkAccount(makeAccount({ userId: i, username: `user${i}`, lastUsedAt: i }));
    }

    const list = listParkedAccounts();
    expect(list).toHaveLength(capacity);
    // userId 1 的 lastUsedAt 最小，应首先被淘汰
    expect(list.some((a) => a.userId === 1)).toBe(false);
  });

  it('takes a parked account out of the registry', () => {
    parkAccount(makeAccount({ userId: 1 }));
    parkAccount(makeAccount({ userId: 2, username: 'lisi' }));

    const taken = takeParkedAccount(2);
    expect(taken?.userId).toBe(2);
    expect(getParkedAccount(2)).toBeNull();
    expect(getParkedAccount(1)).not.toBeNull();
    expect(takeParkedAccount(99)).toBeNull();
  });

  it('removes and clears accounts', () => {
    parkAccount(makeAccount({ userId: 1 }));
    parkAccount(makeAccount({ userId: 2, username: 'lisi' }));

    removeParkedAccount(1);
    expect(listParkedAccounts().map((a) => a.userId)).toEqual([2]);

    clearParkedAccounts();
    expect(listParkedAccounts()).toEqual([]);
    expect(localStorage.getItem(ACCOUNTS_STORE_KEY)).toBeNull();
  });

  it('strips legacy refreshToken fields from persisted metadata', () => {
    localStorage.setItem(
      ACCOUNTS_STORE_KEY,
      JSON.stringify([
        makeAccount({ userId: 1, refreshToken: 'secret-1', lastUsedAt: 100 }),
        makeAccount({ userId: 2, username: 'lisi', refreshToken: 'secret-2', lastUsedAt: 200 }),
      ]),
    );

    const list = listParkedAccounts();
    expect(list.map((a) => a.userId)).toEqual([2, 1]);
    expect(list.every((account) => !('refreshToken' in account))).toBe(true);
    expect(localStorage.getItem(ACCOUNTS_STORE_KEY)).not.toContain('secret-');
  });

  it('ignores corrupted or malformed storage content', () => {
    localStorage.setItem(ACCOUNTS_STORE_KEY, 'not-json');
    expect(listParkedAccounts()).toEqual([]);

    localStorage.setItem(ACCOUNTS_STORE_KEY, JSON.stringify({ userId: 1 }));
    expect(listParkedAccounts()).toEqual([]);

    // 合法条目与非法条目混排时只保留字段完整的条目
    localStorage.setItem(
      ACCOUNTS_STORE_KEY,
      JSON.stringify([
        makeAccount({ userId: 1 }),
        { userId: 2, username: 'broken' },
        { userId: 3, username: 'no-nickname', lastUsedAt: 1 },
      ]),
    );
    expect(listParkedAccounts().map((a) => a.userId)).toEqual([1]);
  });
});
