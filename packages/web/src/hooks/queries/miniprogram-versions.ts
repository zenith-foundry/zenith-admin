import { useMemo } from 'react';
import type { QueryClient } from '@tanstack/react-query';
import {
  miniprogramTesterContract,
  miniprogramVersionContract,
  type MiniprogramVersion,
  type CreateMiniprogramVersionInput,
} from '@zenith/shared/miniprogram';
import { contractKey, createResourceQueries, useApiMutation } from '@/lib/contract-query';

export const {
  keys: miniprogramVersionKeys,
  useList: useMiniprogramVersionList,
  useDetail: useMiniprogramVersionDetail,
  useDelete: useDeleteMiniprogramVersions,
} = createResourceQueries(miniprogramVersionContract);

function invalidateVersion(qc: QueryClient, saved: { id: number }) {
  void qc.invalidateQueries({ queryKey: miniprogramVersionKeys.detail(saved.id) });
  void qc.invalidateQueries({ queryKey: miniprogramVersionKeys.lists });
}

function invalidateOnlineVersion(qc: QueryClient, saved: { accountId: number }) {
  void qc.invalidateQueries({
    queryKey: contractKey(miniprogramVersionContract.list, { query: { accountId: saved.accountId } }),
  });
  void qc.invalidateQueries({
    queryKey: contractKey(miniprogramVersionContract.detail),
    predicate: (query) => (query.state.data as MiniprogramVersion | undefined)?.accountId === saved.accountId,
  });
}

/** useEditModal 约定形态（{ id?, values }）的版本登记 mutation */
export function useSaveMiniprogramVersion() {
  const mutation = useApiMutation(miniprogramVersionContract.create, {
    invalidate: (qc) => {
      void qc.invalidateQueries({ queryKey: miniprogramVersionKeys.lists });
    },
  });
  const { mutateAsync, isPending } = mutation;
  return useMemo(
    () => ({
      isPending,
      mutateAsync: ({ values }: { id?: number; values: CreateMiniprogramVersionInput }) =>
        mutateAsync({ body: values }),
    }),
    [mutateAsync, isPending],
  );
}

export function useSubmitMiniprogramVersionAudit() {
  return useApiMutation(miniprogramVersionContract.submitAudit, { invalidate: invalidateVersion });
}

export function useCancelMiniprogramVersionAudit() {
  return useApiMutation(miniprogramVersionContract.cancelAudit, { invalidate: invalidateVersion });
}

export function useSyncMiniprogramVersionAudit() {
  return useApiMutation(miniprogramVersionContract.syncAudit, { invalidate: invalidateVersion });
}

export function useReleaseMiniprogramVersion() {
  return useApiMutation(miniprogramVersionContract.release, { invalidate: invalidateOnlineVersion });
}

export function useGrayReleaseMiniprogramVersion() {
  return useApiMutation(miniprogramVersionContract.grayRelease, { invalidate: invalidateVersion });
}

export function useRevertGrayMiniprogramVersion() {
  return useApiMutation(miniprogramVersionContract.revertGray, { invalidate: invalidateVersion });
}

export function useRollbackMiniprogramVersion() {
  return useApiMutation(miniprogramVersionContract.rollback, { invalidate: invalidateOnlineVersion });
}

export function useSyncMiniprogramOnlineVersion() {
  return useApiMutation(miniprogramVersionContract.syncOnline, { invalidate: invalidateOnlineVersion });
}

export const {
  keys: miniprogramTesterKeys,
  useList: useMiniprogramTesterList,
  useDetail: useMiniprogramTesterDetail,
} = createResourceQueries(miniprogramTesterContract);

export function useBindMiniprogramTester() {
  return useApiMutation(miniprogramTesterContract.bind, {
    invalidate: (qc) => {
      void qc.invalidateQueries({ queryKey: miniprogramTesterKeys.lists });
    },
  });
}

export function useUnbindMiniprogramTester() {
  return useApiMutation(miniprogramTesterContract.unbind, {
    invalidate: (qc) => {
      void qc.invalidateQueries({ queryKey: miniprogramTesterKeys.lists });
    },
  });
}
