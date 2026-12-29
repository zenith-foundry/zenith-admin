import { useMemo } from 'react';
import {
  miniprogramSubscribeSendContract,
  miniprogramSubscribeTemplateContract,
  type SendMiniprogramSubscribeInput,
} from '@zenith/shared/miniprogram';
import { useApiMutation, createResourceQueries } from '@/lib/contract-query';

export const {
  keys: miniprogramSubscribeTemplateKeys,
  useList: useMiniprogramSubscribeTemplateList,
  useDetail: useMiniprogramSubscribeTemplateDetail,
  useSave: useSaveMiniprogramSubscribeTemplate,
  useDelete: useDeleteMiniprogramSubscribeTemplates,
} = createResourceQueries(miniprogramSubscribeTemplateContract);

/** 从微信同步模板：成功后列表与详情都可能变化，精确失效两类前缀 */
export function useSyncMiniprogramSubscribeTemplates() {
  return useApiMutation(miniprogramSubscribeTemplateContract.sync, {
    invalidate: (qc) => {
      void qc.invalidateQueries({ queryKey: miniprogramSubscribeTemplateKeys.lists });
      void qc.invalidateQueries({ queryKey: [...miniprogramSubscribeTemplateKeys.all, 'detail'] });
    },
  });
}

export const { keys: miniprogramSubscribeSendKeys, useList: useMiniprogramSubscribeSendList } = createResourceQueries(
  miniprogramSubscribeSendContract,
);

export function useSendMiniprogramSubscribe() {
  return useApiMutation(miniprogramSubscribeSendContract.send, {
    invalidate: (qc) => {
      void qc.invalidateQueries({ queryKey: miniprogramSubscribeSendKeys.lists });
    },
  });
}

/** useEditModal 约定形态（{ id?, values }）的发送 mutation */
export function useSaveMiniprogramSubscribeSend() {
  const mutation = useSendMiniprogramSubscribe();
  const { mutateAsync, isPending } = mutation;
  return useMemo(
    () => ({
      isPending,
      mutateAsync: ({ values }: { id?: number; values: SendMiniprogramSubscribeInput }) =>
        mutateAsync({ body: values }),
    }),
    [mutateAsync, isPending],
  );
}
