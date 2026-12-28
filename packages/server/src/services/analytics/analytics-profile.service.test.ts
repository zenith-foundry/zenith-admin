import { describe, expect, it, vi } from 'vitest';
import type { DbExecutor } from '../../db/types';
import { upsertUserProfilesBatch, type ProfileUpsertInput } from './analytics-profile.service';

const baseInput: ProfileUpsertInput = {
  tenantId: 1,
  distinctId: 'u:1',
  identityType: 'admin',
  userId: 1,
  memberId: null,
  displayName: 'alice',
  properties: { source: 'web' },
  isTest: false,
};

describe('analytics-profile.service', () => {
  it('批量画像写入只执行一次插入和一次合并更新', async () => {
    const inserted: unknown[] = [];
    const execute = vi.fn(async () => undefined);
    const executor = {
      insert: () => ({
        values: (rows: unknown[]) => ({
          onConflictDoNothing: async () => {
            inserted.push(...rows);
          },
        }),
      }),
      execute,
    } as unknown as DbExecutor;

    await upsertUserProfilesBatch(executor, [
      baseInput,
      {
        ...baseInput,
        tenantId: null,
        distinctId: 'anon-1',
        identityType: 'anonymous',
        userId: null,
        displayName: null,
      },
    ]);

    expect(inserted).toHaveLength(2);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('空输入短路，不触发数据库操作', async () => {
    const execute = vi.fn();
    const insert = vi.fn();
    await upsertUserProfilesBatch({ insert, execute } as unknown as DbExecutor, []);
    expect(insert).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });
});
