import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  granted: new Set<string>(),
  selectResults: [] as unknown[][],
  hasPermission: vi.fn(),
  currentUser: vi.fn(() => ({ userId: 1, username: 'workflow-user', roles: [], tenantId: null })),
}));

vi.mock('../../db', () => {
  function createQuery() {
    const query: Record<string, unknown> = {
      from: () => query,
      leftJoin: () => query,
      innerJoin: () => query,
      where: () => query,
      orderBy: () => query,
      limit: async () => mocks.selectResults.shift() ?? [],
      then: (resolve: (value: unknown[]) => unknown, reject: (reason: unknown) => unknown) =>
        Promise.resolve(mocks.selectResults.shift() ?? []).then(resolve, reject),
    };
    return query;
  }
  return { db: { select: vi.fn(() => createQuery()) } };
});

vi.mock('../../lib/context', () => ({
  currentUser: mocks.currentUser,
  hasPermission: mocks.hasPermission,
}));

vi.mock('../../lib/tenant', () => ({
  tenantCondition: () => undefined,
  tenantScope: () => undefined,
}));

vi.mock('../../lib/workflow-outbound', () => ({
  assertSafeWorkflowUrl: vi.fn(),
  workflowHttp: vi.fn(),
}));

vi.mock('../../lib/secret-crypto', () => ({
  decryptSecret: () => null,
  encryptSecret: () => '',
}));

import {
  fetchDataSourceOptions,
  fetchDataSourceRecord,
  workflowFormSchemaReferencesDataSource,
} from './workflow-data-source.service';

function dataSourceRow(id: number) {
  return {
    id,
    name: 'mock-source',
    method: 'GET',
    url: 'mock://workflow/users',
    headersEncrypted: null,
    itemsPath: null,
    valueField: 'id',
    labelField: 'name',
    keywordParam: null,
    status: 'enabled',
    remark: null,
    tenantId: null,
  };
}

function formWithDataSource(dataSourceId: number) {
  return {
    fields: [
      {
        key: 'owner',
        type: 'select',
        dataSourceId,
        autoFill: { targets: ['ownerName'], dataSourceFieldMap: { ownerName: 'name' } },
      },
    ],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.granted.clear();
  mocks.selectResults.length = 0;
  mocks.hasPermission.mockImplementation(async (...codes: string[]) => codes.some((code) => mocks.granted.has(code)));
});

describe('workflow data source runtime authorization', () => {
  it('allows administrators with workflow:datasource:list to read all sources', async () => {
    mocks.granted.add('workflow:datasource:list');
    mocks.selectResults.push([dataSourceRow(10)], [dataSourceRow(10)]);

    const options = await fetchDataSourceOptions(10, '');

    expect(options).toHaveLength(3);
    expect(mocks.selectResults).toHaveLength(0);
  });

  it('rejects an authenticated user without workflow permissions', async () => {
    await expect(fetchDataSourceOptions(11, '')).rejects.toMatchObject({ status: 403 });
    expect(mocks.selectResults).toHaveLength(0);
  });

  it('allows a workflow runtime user only when a published form references the source', async () => {
    mocks.granted.add('workflow:instance:create');
    mocks.selectResults.push([{ schema: formWithDataSource(12) }], [dataSourceRow(12)], [dataSourceRow(12)]);

    const options = await fetchDataSourceOptions(12, '');

    expect(options).toHaveLength(3);
    expect(mocks.selectResults).toHaveLength(0);
  });

  it('rejects a workflow runtime user when no published form references the source', async () => {
    mocks.granted.add('workflow:task:handle');
    mocks.selectResults.push([{ schema: { fields: [] } }]);

    await expect(fetchDataSourceOptions(13, '')).rejects.toMatchObject({ status: 403 });
    expect(mocks.selectResults).toHaveLength(0);
  });

  it('filters record fields to the mapping declared by the published form', async () => {
    mocks.granted.add('workflow:task:handle');
    mocks.selectResults.push([{ schema: formWithDataSource(14) }], [dataSourceRow(14)], [dataSourceRow(14)]);

    const record = await fetchDataSourceRecord(14, '1');

    expect(record).toEqual({ name: expect.any(String) });
  });
});

describe('workflowFormSchemaReferencesDataSource', () => {
  it('finds data sources in nested form layouts', () => {
    const schema = {
      fields: [{ type: 'row', columns: [{ fields: [{ type: 'select', dataSourceId: 8 }] }] }],
    };
    expect(workflowFormSchemaReferencesDataSource(schema, 8)).toBe(true);
    expect(workflowFormSchemaReferencesDataSource(schema, 9)).toBe(false);
  });
});
