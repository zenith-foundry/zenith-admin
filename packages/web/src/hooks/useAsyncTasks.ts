import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { WsMessage } from '@zenith/shared/platform';
import { asyncTaskContract, type AsyncTaskSummary } from '@zenith/shared/tasks';
import { api } from '@/lib/contract-query';
import { useWebSocket, useWsConnected } from '@/hooks/useWebSocket';

const ACTIVE_STATUSES = new Set<AsyncTaskSummary['status']>(['pending', 'running']);
/** 断线兜底轮询间隔（毫秒）：WS 在线时不做定时请求，仅断线且有进行中任务时低频拉取。 */
const FALLBACK_POLL_INTERVAL_MS = 15_000;

export interface UseMyAsyncTasksOptions {
  /** 只关注这些任务类型（不传 = 全部） */
  taskTypes?: string[];
  pageSize?: number;
  /** 是否立即拉取；TaskTray 等可延迟到空闲或首次展开后再启用 */
  enabled?: boolean;
}

/**
 * 「我的异步任务」摘要：WS 为主实时失效，断线且有进行中任务时低频轮询兜底。
 */
export function useMyAsyncTasks(options: UseMyAsyncTasksOptions = {}) {
  const { pageSize = 20, enabled = true } = options;
  const taskTypesKey = options.taskTypes?.join(',') ?? '';
  const queryClient = useQueryClient();
  const wsConnected = useWsConnected();
  const [manualLoading, setManualLoading] = useState(false);
  const queryKey = useMemo(
    () => ['async-tasks', 'mine', { pageSize, taskTypes: taskTypesKey }] as const,
    [pageSize, taskTypesKey],
  );

  const tasksQuery = useQuery({
    queryKey,
    enabled,
    queryFn: async () => {
      const data = await api(
        asyncTaskContract.mine,
        {
          query: { page: 1, pageSize, taskTypes: options.taskTypes?.length ? options.taskTypes : undefined },
        },
        { silent: true },
      );
      return data.list;
    },
    refetchInterval: (query) => {
      if (wsConnected) return false;
      return (query.state.data ?? []).some((t) => ACTIVE_STATUSES.has(t.status)) ? FALLBACK_POLL_INTERVAL_MS : false;
    },
    refetchIntervalInBackground: false,
  });
  const tasks = tasksQuery.data ?? [];
  const { refetch, isLoading } = tasksQuery;

  const refresh = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!opts?.silent) setManualLoading(true);
      try {
        await refetch();
      } finally {
        if (!opts?.silent) setManualLoading(false);
      }
    },
    [refetch],
  );

  useWebSocket(
    useCallback(
      (message: WsMessage) => {
        if (message.type !== 'task:changed') return;
        void queryClient.invalidateQueries({ queryKey, exact: true }, { cancelRefetch: false });
      },
      [queryClient, queryKey],
    ),
    enabled,
  );

  // WS 断线重连后补齐断线期间漏掉的状态；首次连接不重复拉取。
  const wasConnectedRef = useRef(false);
  const everConnectedRef = useRef(false);
  useEffect(() => {
    if (!enabled) return;
    if (wsConnected) {
      if (!wasConnectedRef.current && everConnectedRef.current) {
        void queryClient.invalidateQueries({ queryKey, exact: true }, { cancelRefetch: false });
      }
      everConnectedRef.current = true;
      wasConnectedRef.current = true;
    } else {
      wasConnectedRef.current = false;
    }
  }, [enabled, queryClient, queryKey, wsConnected]);

  // 轮询兜底：仅当存在进行中任务时轮询
  const hasActive = tasks.some((t) => ACTIVE_STATUSES.has(t.status));

  return { tasks, loading: isLoading || manualLoading, refresh, hasActive };
}

/** 订阅任务变更，调用方经当前会话的查询重新读取任务。 */
export function useTaskProgressEvents(onChange: (stateChanged: boolean) => void) {
  const handlerRef = useRef(onChange);
  handlerRef.current = onChange;
  useWebSocket(
    useCallback((message: WsMessage) => {
      if (message.type === 'task:changed') handlerRef.current(message.payload.stateChanged);
    }, []),
  );
}
