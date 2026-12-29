import { useMemo } from 'react';
import { miniprogramUserContract, type UpdateMiniprogramUserInput } from '@zenith/shared/miniprogram';
import { useApiMutation, createResourceQueries } from '@/lib/contract-query';

export const {
  keys: miniprogramUserKeys,
  useList: useMiniprogramUserList,
  useDetail: useMiniprogramUserDetail,
} = createResourceQueries(miniprogramUserContract);

export function useUpdateMiniprogramUser() {
  return useApiMutation(miniprogramUserContract.update, {
    invalidate: (qc, saved) => {
      void qc.invalidateQueries({ queryKey: miniprogramUserKeys.detail(saved.id) });
      void qc.invalidateQueries({ queryKey: miniprogramUserKeys.lists });
    },
  });
}

/** useEditModal 约定形态（{ id, values }）的保存 mutation */
export function useSaveMiniprogramUser() {
  const mutation = useApiMutation(miniprogramUserContract.update, {
    invalidate: (qc, saved) => {
      void qc.invalidateQueries({ queryKey: miniprogramUserKeys.detail(saved.id) });
      void qc.invalidateQueries({ queryKey: miniprogramUserKeys.lists });
    },
  });
  const { mutateAsync, isPending } = mutation;
  return useMemo(
    () => ({
      isPending,
      mutateAsync: ({ id, values }: { id?: number; values: UpdateMiniprogramUserInput }) => {
        if (id === undefined) throw new Error('缺少小程序用户 ID');
        return mutateAsync({ params: { id }, body: values });
      },
    }),
    [mutateAsync, isPending],
  );
}

export function useBindMiniprogramUserMember() {
  return useApiMutation(miniprogramUserContract.bindMember, {
    invalidate: (qc, saved) => {
      void qc.invalidateQueries({ queryKey: miniprogramUserKeys.detail(saved.id) });
      void qc.invalidateQueries({ queryKey: miniprogramUserKeys.lists });
    },
  });
}
