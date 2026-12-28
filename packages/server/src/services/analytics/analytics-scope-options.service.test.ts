import { getTableName, type Table } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getScopeOptions } from './analytics-scope-options.service';

const { currentUser, sites, events, budget } = vi.hoisted(() => ({
  currentUser: vi.fn(),
  sites: vi.fn(),
  events: vi.fn(),
  budget: vi.fn((load: () => Promise<unknown>) => load()),
}));

vi.mock('../../config', async (load) => {
  const actual = await load<typeof import('../../config')>();
  return { ...actual, config: { ...actual.config, multiTenantMode: true } };
});
vi.mock('../../lib/context', () => ({ currentUser }));
vi.mock('./analytics-query-budget', () => ({ runAnalyticsQuery: budget }));
vi.mock('../../db', () => ({
  db: {
    select: () => ({
      from: (table: Table) => {
        const query = {
          where: () => query,
          groupBy: () => query,
          orderBy: () => query,
          limit: getTableName(table) === 'analytics_sites' ? sites : events,
        };
        return query;
      },
    }),
  },
}));

describe('analytics scope options', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    sites.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shares one budgeted event scan per scope while reading the site options afresh', async () => {
    currentUser.mockReturnValue({ roles: ['user'], tenantId: 10 });
    const pending = Promise.withResolvers<Array<{ appId: string }>>();
    events.mockReturnValueOnce(pending.promise);
    sites.mockResolvedValueOnce([{ id: 1, name: 'Managed site', appId: 'portal' }]);

    const first = getScopeOptions();
    const concurrent = getScopeOptions();
    expect(budget).toHaveBeenCalledTimes(1);
    expect(events).toHaveBeenCalledTimes(1);
    pending.resolve([{ appId: 'portal' }, { appId: 'web' }]);
    await expect(first).resolves.toMatchObject({ appIds: ['portal', 'web'] });
    await expect(concurrent).resolves.toMatchObject({ appIds: ['portal', 'web'] });

    sites.mockResolvedValueOnce([{ id: 2, name: 'New site', appId: 'another' }]);
    await expect(getScopeOptions()).resolves.toMatchObject({ appIds: ['another', 'portal', 'web'] });
    expect(sites).toHaveBeenCalledTimes(3);
    expect(events).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(40_000);
    events.mockResolvedValueOnce([{ appId: 'web-next' }]);
    await expect(getScopeOptions()).resolves.toMatchObject({ appIds: ['web-next'] });
    expect(budget).toHaveBeenCalledTimes(2);
  });

  it('keeps platform, tenantless and tenant scopes isolated', async () => {
    events
      .mockResolvedValueOnce([{ appId: 'all-scope-app' }])
      .mockResolvedValueOnce([{ appId: 'tenantless-app' }])
      .mockResolvedValueOnce([{ appId: 'tenant-app' }]);

    currentUser.mockReturnValue({ roles: ['super_admin'], tenantId: null });
    await expect(getScopeOptions()).resolves.toMatchObject({ appIds: ['all-scope-app'] });
    currentUser.mockReturnValue({ roles: ['user'], tenantId: null });
    await expect(getScopeOptions()).resolves.toMatchObject({ appIds: ['tenantless-app'] });
    currentUser.mockReturnValue({ roles: ['super_admin'], tenantId: null, viewingTenantId: 11 });
    await expect(getScopeOptions()).resolves.toMatchObject({ appIds: ['tenant-app'] });
    currentUser.mockReturnValue({ roles: ['user'], tenantId: 11 });
    await expect(getScopeOptions()).resolves.toMatchObject({ appIds: ['tenant-app'] });
    expect(events).toHaveBeenCalledTimes(3);
  });

  it('allows a new scan after the query budget rejects a request', async () => {
    currentUser.mockReturnValue({ roles: ['user'], tenantId: 12 });
    budget.mockRejectedValueOnce(new Error('query budget exhausted'));
    await expect(getScopeOptions()).rejects.toThrow('query budget exhausted');

    events.mockResolvedValueOnce([{ appId: 'recovered' }]);
    await expect(getScopeOptions()).resolves.toMatchObject({ appIds: ['recovered'] });
    expect(budget).toHaveBeenCalledTimes(2);
  });
});
