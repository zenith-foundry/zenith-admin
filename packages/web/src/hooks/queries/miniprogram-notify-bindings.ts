import { miniprogramNotifyBindingContract } from '@zenith/shared/miniprogram';
import { createResourceQueries } from '@/lib/contract-query';

export const {
  keys: miniprogramNotifyBindingKeys,
  useList: useMiniprogramNotifyBindingList,
  useDetail: useMiniprogramNotifyBindingDetail,
  useSave: useSaveMiniprogramNotifyBinding,
  useDelete: useDeleteMiniprogramNotifyBindings,
} = createResourceQueries(miniprogramNotifyBindingContract);
