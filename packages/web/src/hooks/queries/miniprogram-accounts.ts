import { miniprogramAccountContract } from '@zenith/shared/miniprogram';
import { useApiMutation, useApiQuery, createResourceQueries } from '@/lib/contract-query';

export const {
  keys: miniprogramAccountKeys,
  useList: useMiniprogramAccountList,
  useDetail: useMiniprogramAccountDetail,
  useSave: useSaveMiniprogramAccount,
  useDelete: useDeleteMiniprogramAccounts,
} = createResourceQueries(miniprogramAccountContract);

/** 账号切换器下拉源：取列表首页（最多 100 条），key 落在 lists 前缀下随保存 / 删除失效 */
export function useMiniprogramAccountOptions() {
  return useApiQuery(miniprogramAccountContract.list, { query: { page: 1, pageSize: 100 } });
}

/** 设为默认会同时改变原默认账号：全部详情与列表（含切换器下拉源）都需失效 */
export function useSetDefaultMiniprogramAccount() {
  return useApiMutation(miniprogramAccountContract.setDefault, {
    invalidate: (qc) => {
      void qc.invalidateQueries({ queryKey: [...miniprogramAccountKeys.all, 'detail'] });
      void qc.invalidateQueries({ queryKey: miniprogramAccountKeys.lists });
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
