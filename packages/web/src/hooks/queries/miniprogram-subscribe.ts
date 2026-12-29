import { useMemo } from 'react';
import {
  miniprogramSubscribeSendContract,
  miniprogramSubscribeTemplateContract,
  miniprogramNotifyBindingContract,
  type SendMiniprogramSubscribeInput,
} from '@zenith/shared/miniprogram';
import { contractKey, useApiMutation, createResourceQueries } from '@/lib/contract-query';

export const {
  keys: miniprogramSubscribeTemplateKeys,
  useList: useMiniprogramSubscribeTemplateList,
  useDetail: useMiniprogramSubscribeTemplateDetail,
  useSave: useSaveMiniprogramSubscribeTemplate,
  useDelete: useDeleteMiniprogramSubscribeTemplates,
} = createResourceQueries(miniprogramSubscribeTemplateContract, {
  onSaved: (qc, saved) => {
    void qc.invalidateQueries({
      queryKey: contractKey(miniprogramNotifyBindingContract.list, { query: { accountId: saved.accountId } }),
    });
  },
  onDeleted: (qc) => {
    void qc.invalidateQueries({ queryKey: contractKey(miniprogramNotifyBindingContract.list) });
  },
});

/** 从微信同步模板：成功后列表与详情都可能变化，精确失效两类前缀 */
export function useSyncMiniprogramSubscribeTemplates() {
  return useApiMutation(miniprogramSubscribeTemplateContract.sync, {
    invalidate: (qc, _result, { body }) => {
      void qc.invalidateQueries({
        queryKey: contractKey(miniprogramNotifyBindingContract.list, { query: { accountId: body.accountId } }),
      });
      void qc.invalidateQueries({
        queryKey: contractKey(miniprogramSubscribeTemplateContract.list, { query: { accountId: body.accountId } }),
      });
      void qc.invalidateQueries({
        queryKey: contractKey(miniprogramSubscribeTemplateContract.detail),
        predicate: (query) => (query.state.data as { accountId?: number } | undefined)?.accountId === body.accountId,
      });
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
