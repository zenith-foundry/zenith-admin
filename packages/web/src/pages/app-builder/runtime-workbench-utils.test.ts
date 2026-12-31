import { describe, expect, it } from 'vitest';
import type { AppBuilderRuntime } from '@zenith/shared/app-builder';
import { formatWorkbenchMetricValue, resolveLedgerRecordTarget } from './runtime-workbench-utils';

function runtime(pages: AppBuilderRuntime['pages']): AppBuilderRuntime {
  return {
    appId: 1,
    appName: '测试应用',
    version: 1,
    models: [],
    forms: [],
    pages,
    navigation: [],
    homePageKey: pages[0]?.key ?? null,
  };
}

describe('runtime workbench helpers', () => {
  it('prefers the detail page for ledger todo deep links and falls back to the model list page', () => {
    const detail = resolveLedgerRecordTarget(
      runtime([
        { key: 'asset_list', label: '列表', component: 'list', model: 'asset', viewKey: 'all' },
        { key: 'asset_detail', label: '详情', component: 'detail', model: 'asset' },
      ]),
      'asset',
    );
    expect(detail).toEqual({ pageKey: 'asset_detail', fallback: false });

    const fallback = resolveLedgerRecordTarget(
      runtime([{ key: 'asset_list', label: '列表', component: 'list', model: 'asset', viewKey: 'all' }]),
      'asset',
    );
    expect(fallback).toEqual({ pageKey: 'asset_list', fallback: true });
    expect(resolveLedgerRecordTarget(runtime([]), 'asset')).toBeUndefined();
  });

  it('formats metric values without locale-dependent output', () => {
    expect(formatWorkbenchMetricValue(12)).toBe('12');
    expect(formatWorkbenchMetricValue(12.5)).toBe('12.5');
    expect(formatWorkbenchMetricValue(12.345)).toBe('12.35');
    expect(formatWorkbenchMetricValue(null)).toBe('—');
    expect(formatWorkbenchMetricValue(Number.NaN)).toBe('—');
  });
});
