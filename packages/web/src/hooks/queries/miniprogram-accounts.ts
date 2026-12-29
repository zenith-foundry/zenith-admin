import { miniprogramAccountContract } from '@zenith/shared/miniprogram';
import { useApiMutation, useApiQuery, createResourceQueries } from '@/lib/contract-query';

export const {
  keys: miniprogramAccountKeys,
  useList: useMiniprogramAccountList,
  useDetail: useMiniprogramAccountDetail,
  useSave: useSaveMiniprogramAccount,
  useDelete: useDeleteMiniprogramAccounts,
  useLookup: useMiniprogramAccountOptions,
} = createResourceQueries(miniprogramAccountContract);

/** 设为默认会同时改变原默认账号：全部详情与列表（含切换器下拉源）都需失效 */
export function useSetDefaultMiniprogramAccount() {
  return useApiMutation(miniprogramAccountContract.setDefault, {
    invalidate: (qc) => {
      void qc.invalidateQueries({ queryKey: [...miniprogramAccountKeys.all, 'detail'] });
      void qc.invalidateQueries({ queryKey: miniprogramAccountKeys.lists });
      void qc.invalidateQueries({ queryKey: miniprogramAccountKeys.lookup });
    },
  });
}

/** 服务器配置明文（Token/AESKey）：独立权限 miniprogram:account:token，弹窗打开时才请求 */
export function useMiniprogramServerConfig(id: number | null | undefined, enabled = true) {
  return useApiQuery(
    miniprogramAccountContract.serverConfig,
    { params: { id: id ?? 0 } },
    { enabled: !!id && enabled },
  );
}

/** 测试连接只校验凭证并刷新 access_token 缓存，不改变账号数据 */
export function useTestMiniprogramAccount() {
  return useApiMutation(miniprogramAccountContract.testConnection);
}

/** 支付配置校验：检查当前租户下是否存在 wechatAppId 与该小程序 AppID 一致的微信支付渠道配置 */
export function useMiniprogramPaymentBinding(id: number | null | undefined, enabled = true) {
  return useApiQuery(
    miniprogramAccountContract.paymentBinding,
    { params: { id: id ?? 0 } },
    { enabled: !!id && enabled },
  );
}
