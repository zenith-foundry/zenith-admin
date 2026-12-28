import { beforeEach, describe, expect, it, vi } from 'vitest';

const execute = vi.hoisted(() => vi.fn());
vi.mock('../../../db', () => ({ db: { execute } }));

import { getDbInfo, getDbSample } from './db-info';
import { cache } from './monitor-cache';

beforeEach(() => {
  delete cache.db;
  execute.mockReset().mockResolvedValue([]);
});

describe('database connection sampling', () => {
  it('uses each process limit and excludes idle and non-business connections from pool occupancy', async () => {
    const apiA = 'zenith-api-1-aaaaaaaaaaaaaaaa-20';
    const apiB = 'zenith-api-1-bbbbbbbbbbbbbbbb-40';
    const worker = 'zenith-worker-1-cccccccccccccccc-8';
    execute.mockResolvedValueOnce([]).mockResolvedValueOnce([
      { pool_name: apiA, state: 'active', c: 2 },
      { pool_name: apiA, state: 'idle in transaction', c: 1 },
      { pool_name: apiA, state: 'idle in transaction (aborted)', c: 1 },
      { pool_name: apiA, state: 'idle', c: 10 },
      { pool_name: apiB, state: 'active', c: 12 },
      { pool_name: worker, state: 'idle', c: 2 },
      { pool_name: 'zenith-api-admin-1', state: 'active', c: 2 },
      { pool_name: 'zenith-worker-1', state: 'active', c: 4 },
      { pool_name: null, state: 'active', c: 7 },
    ]);

    const sample = await getDbSample();
    expect(sample?.processPools).toEqual([
      {
        role: 'api',
        processId: 1,
        instanceId: 'bbbbbbbbbbbbbbbb',
        poolLimit: 40,
        occupiedConnections: 12,
        utilization: 0.3,
      },
      {
        role: 'api',
        processId: 1,
        instanceId: 'aaaaaaaaaaaaaaaa',
        poolLimit: 20,
        occupiedConnections: 4,
        utilization: 0.2,
      },
      {
        role: 'worker',
        processId: 1,
        instanceId: 'cccccccccccccccc',
        poolLimit: 8,
        occupiedConnections: 0,
        utilization: 0,
      },
    ]);
    expect(await getDbInfo()).toMatchObject({ activeConnections: 27, totalConnections: 41 });
    expect(execute).toHaveBeenCalledTimes(5);
  });

  it('reports unknown occupancy when session state is hidden', async () => {
    const pool_name = 'zenith-all-1-aaaaaaaaaaaaaaaa-20';
    execute.mockResolvedValueOnce([]).mockResolvedValueOnce([
      { pool_name, state: null, c: 2 },
      { pool_name, state: 'active', c: 1 },
    ]);

    expect((await getDbSample())?.processPools).toMatchObject([
      { role: 'all', poolLimit: 20, occupiedConnections: null, utilization: null },
    ]);
  });
});
