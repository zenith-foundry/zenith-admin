import { useMemo } from 'react';
import {
  miniprogramContentCheckContract,
  type MediaCheckMiniprogramContentInput,
  type TextCheckMiniprogramContentInput,
} from '@zenith/shared/miniprogram';
import { createResourceQueries, useApiMutation } from '@/lib/contract-query';

export const {
  keys: miniprogramContentCheckKeys,
  useList: useMiniprogramContentCheckList,
  useDetail: useMiniprogramContentCheckDetail,
} = createResourceQueries(miniprogramContentCheckContract);

export function useSaveMiniprogramTextCheck() {
  const mutation = useApiMutation(miniprogramContentCheckContract.textCheck, {
    invalidate: (qc) => {
      void qc.invalidateQueries({ queryKey: miniprogramContentCheckKeys.lists });
    },
  });
  const { mutateAsync, isPending } = mutation;
  return useMemo(
    () => ({
      isPending,
      mutateAsync: ({ values }: { id?: number; values: TextCheckMiniprogramContentInput }) =>
        mutateAsync({ body: values }),
    }),
    [mutateAsync, isPending],
  );
}

export function useSaveMiniprogramMediaCheck() {
  const mutation = useApiMutation(miniprogramContentCheckContract.mediaCheck, {
    invalidate: (qc) => {
      void qc.invalidateQueries({ queryKey: miniprogramContentCheckKeys.lists });
    },
  });
  const { mutateAsync, isPending } = mutation;
  return useMemo(
    () => ({
      isPending,
      mutateAsync: ({ values }: { id?: number; values: MediaCheckMiniprogramContentInput }) =>
        mutateAsync({ body: values }),
    }),
    [mutateAsync, isPending],
  );
}
