import { miniprogramStatsContract } from '@zenith/shared/miniprogram';
import type { QueryClient } from '@tanstack/react-query';
import { contractKey, useApiMutation, useApiQuery } from '@/lib/contract-query';

/** 最近一次官方数据统计快照：按当前账号切换手动触发 */
export function useMiniprogramStatsLatest(accountId: number | null | undefined, enabled = true) {
  return useApiQuery(
    miniprogramStatsContract.latest,
    { query: { accountId: accountId ?? 0 } },
    { enabled: !!accountId && enabled },
  );
}

/** 同步官方 datacube 数据：durable 命令，成功后刷新最近快照 */
export function useSyncMiniprogramStats() {
  return useApiMutation(miniprogramStatsContract.sync, {
    invalidate: (qc, saved) => void invalidateAfterMiniprogramStatsSync(qc, saved.accountId),
  });
}

export function invalidateAfterMiniprogramStatsSync(qc: QueryClient, accountId: number) {
  return qc.invalidateQueries({
    queryKey: contractKey(miniprogramStatsContract.latest, { query: { accountId } }),
  });
}
