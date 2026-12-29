import {
  miniprogramPrivacyGuideContract,
  miniprogramPublicContract,
  type MiniprogramPrivacyGuide,
} from '@zenith/shared/miniprogram';
import { contractKey, createResourceQueries, useApiMutation } from '@/lib/contract-query';

export const {
  keys: miniprogramPrivacyGuideKeys,
  useList: useMiniprogramPrivacyGuideList,
  useDetail: useMiniprogramPrivacyGuideDetail,
  useSave: useSaveMiniprogramPrivacyGuide,
  useDelete: useDeleteMiniprogramPrivacyGuides,
} = createResourceQueries(miniprogramPrivacyGuideContract);

/** 发布隐私指引版本：同账号只有一条已发布，列表与详情都需要刷新 */
export function usePublishMiniprogramPrivacyGuide() {
  return useApiMutation(miniprogramPrivacyGuideContract.publish, {
    invalidate: (qc, saved) => {
      void qc.invalidateQueries({
        queryKey: contractKey(miniprogramPrivacyGuideContract.list, { query: { accountId: saved.accountId } }),
      });
      void qc.invalidateQueries({
        queryKey: contractKey(miniprogramPrivacyGuideContract.detail),
        predicate: (query) => {
          const cached = query.state.data as MiniprogramPrivacyGuide | undefined;
          return cached?.accountId === saved.accountId && cached.id !== saved.id && cached.published;
        },
      });
      void qc.invalidateQueries({
        queryKey: contractKey(miniprogramPrivacyGuideContract.detail, { params: { id: saved.id } }),
      });
      void qc.invalidateQueries({
        queryKey: contractKey(miniprogramPublicContract.privacy, { params: { accountId: saved.accountId } }),
      });
    },
  });
}
