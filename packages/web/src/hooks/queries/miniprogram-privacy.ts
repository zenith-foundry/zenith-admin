import { miniprogramPrivacyGuideContract } from '@zenith/shared/miniprogram';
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
    invalidate: (qc) => {
      void qc.invalidateQueries({ queryKey: miniprogramPrivacyGuideKeys.lists });
      void qc.invalidateQueries({ queryKey: [...miniprogramPrivacyGuideKeys.all, 'detail'] });
      void qc.invalidateQueries({ queryKey: contractKey(miniprogramPrivacyGuideContract.publish) });
    },
  });
}
