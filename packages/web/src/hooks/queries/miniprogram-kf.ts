import { miniprogramKfSessionContract } from '@zenith/shared/miniprogram';
import { contractKey, createResourceQueries, useApiMutation, useApiQuery } from '@/lib/contract-query';

export const {
  keys: miniprogramKfSessionKeys,
  useList: useMiniprogramKfSessionList,
  useDetail: useMiniprogramKfSessionDetail,
} = createResourceQueries(miniprogramKfSessionContract);

/** 会话消息列表：打开会话弹窗时加载最近 100 条 */
export function useMiniprogramKfMessages(sessionId?: number, enabled = true) {
  return useApiQuery(
    miniprogramKfSessionContract.messages,
    { params: { id: sessionId ?? 0 }, query: { page: 1, pageSize: 100 } },
    { enabled: !!sessionId && enabled },
  );
}

export function useCloseMiniprogramKfSession() {
  return useApiMutation(miniprogramKfSessionContract.close, {
    invalidate: (qc, saved) => {
      void qc.invalidateQueries({ queryKey: miniprogramKfSessionKeys.detail(saved.id) });
      void qc.invalidateQueries({ queryKey: miniprogramKfSessionKeys.lists });
    },
  });
}

export function useReplyMiniprogramKfSession() {
  return useApiMutation(miniprogramKfSessionContract.reply, {
    invalidate: (qc, _saved, vars) => {
      void qc.invalidateQueries({
        queryKey: contractKey(miniprogramKfSessionContract.messages, { params: { id: vars.params.id } }),
      });
      void qc.invalidateQueries({ queryKey: miniprogramKfSessionKeys.detail(vars.params.id) });
      void qc.invalidateQueries({ queryKey: miniprogramKfSessionKeys.lists });
    },
  });
}
