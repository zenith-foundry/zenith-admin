import type { AppBuilderRuntime } from '@zenith/shared/app-builder';

/** 台账待办点击后的运行端深链目标：优先详情页，其次模型列表页。 */
export function resolveLedgerRecordTarget(
  runtime: AppBuilderRuntime,
  modelKey: string,
): { readonly pageKey: string; readonly fallback: boolean } | undefined {
  const detail = runtime.pages.find((page) => page.component === 'detail' && page.model === modelKey);
  if (detail) return { pageKey: detail.key, fallback: false };
  const list = runtime.pages.find((page) => page.component === 'list' && page.model === modelKey);
  return list ? { pageKey: list.key, fallback: true } : undefined;
}

export function formatWorkbenchMetricValue(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(2).replace(/\.?0+$/, '');
}
