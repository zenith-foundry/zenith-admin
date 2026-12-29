import { useEffect, useCallback, useMemo, useRef } from 'react';
import { useMiniprogramAccountOptions } from '@/hooks/queries/miniprogram-accounts';
import { optionalNumberField, usePageSearch } from '@/lib/page-search';

const STORAGE_KEY = 'miniprogram_current_account';
const accountSearch = { accountId: optionalNumberField({ integer: true, positive: true }) };

/** 小程序管理共享 hook：加载账号列表 + 维护「当前小程序」选择（localStorage 持久化，跨页面共享） */
export function useMiniprogramAccounts() {
  const {
    values: { accountId },
    set,
  } = usePageSearch(accountSearch);
  const accountsQuery = useMiniprogramAccountOptions();
  const accounts = useMemo(() => accountsQuery.data?.list ?? [], [accountsQuery.data?.list]);
  const storedId = Number(localStorage.getItem(STORAGE_KEY));
  const defaultId = (
    accounts.find((a) => a.id === storedId) ??
    accounts.find((a) => a.isDefault && a.status === 'enabled') ??
    accounts.find((a) => a.status === 'enabled') ??
    accounts.find((a) => a.isDefault) ??
    accounts[0]
  )?.id;
  const currentId = accounts.some((account) => account.id === accountId) ? (accountId ?? null) : (defaultId ?? null);

  const currentIdRef = useRef<number | null>(currentId);
  currentIdRef.current = currentId;

  const setCurrentId = useCallback(
    (id: number | null) => {
      set({ accountId: id ?? undefined }, { resetListPages: true });
      if (id == null) localStorage.removeItem(STORAGE_KEY);
      else localStorage.setItem(STORAGE_KEY, String(id));
    },
    [set],
  );

  useEffect(() => {
    if (!accountsQuery.isSuccess) return;
    if (accountId !== (currentId ?? undefined)) set({ accountId: currentId ?? undefined }, { replace: true });
  }, [accountId, accountsQuery.isSuccess, currentId, set]);

  return { accounts, currentId, currentIdRef, setCurrentId, loading: accountsQuery.isFetching };
}
