import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { appBuilderKeys, invalidateRuntimeAfterRelease } from './app-builder';

describe('application release cache', () => {
  it('invalidates cached projections for the changed application only', () => {
    const client = new QueryClient();
    const detail = appBuilderKeys.record(7, 'asset', 1);
    const filteredList = appBuilderKeys.recordsQuery(7, 'asset', { page: 2, search: 'network' });
    const related = appBuilderKeys.relatedRecords(7, 'asset_detail', 'tickets', 1);
    const unrelatedRecord = appBuilderKeys.record(8, 'asset', 1);
    const unrelatedList = appBuilderKeys.recordsQuery(8, 'asset', { page: 2, search: 'network' });
    const unrelatedRelated = appBuilderKeys.relatedRecords(8, 'asset_detail', 'tickets', 1);
    const resetKeys = [detail, filteredList, related];
    const affectedKeys = [appBuilderKeys.runtimeApps];
    client.setQueryData(appBuilderKeys.runtime(7), { version: 1 });
    const unaffectedKeys = [unrelatedRecord, unrelatedList, unrelatedRelated, appBuilderKeys.runtime(8)];

    for (const queryKey of [...resetKeys, ...affectedKeys, ...unaffectedKeys])
      client.setQueryData(queryKey, { old: true });

    invalidateRuntimeAfterRelease(client, 7);
    expect(client.getQueryData(appBuilderKeys.runtime(7))).toBeUndefined();
    for (const queryKey of resetKeys) expect(client.getQueryData(queryKey)).toBeUndefined();

    for (const queryKey of affectedKeys) expect(client.getQueryState(queryKey)?.isInvalidated).toBe(true);
    for (const queryKey of unaffectedKeys) expect(client.getQueryState(queryKey)?.isInvalidated).toBe(false);
    client.clear();
  });
});
