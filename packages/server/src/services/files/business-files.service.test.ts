import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sql, type SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';

const mocks = vi.hoisted(() => ({
  deletedRows: [{ id: 1 }] as Array<{ id: number }>,
  deleteWhere: undefined as SQL | undefined,
  visibleCondition: undefined as SQL | undefined,
}));

vi.mock('../../db', () => ({
  db: {
    delete: () => ({
      where: (condition: SQL | undefined) => ({
        returning: async () => {
          mocks.deleteWhere = condition;
          return mocks.deletedRows;
        },
      }),
    }),
  },
}));

vi.mock('../../lib/context', () => ({
  currentUser: () => ({ userId: 5, username: 'file-user', roles: [], tenantId: null }),
}));

vi.mock('../../lib/tenant', () => ({
  tenantCondition: () => undefined,
  getCreateTenantId: () => null,
}));

vi.mock('./business-file-access.service', () => ({
  visibleBusinessFileCondition: async () => mocks.visibleCondition,
}));

vi.mock('./files.service', () => ({
  getStorageConfigMap: vi.fn(),
}));

import { removeBusinessFile } from './business-files.service';

beforeEach(() => {
  mocks.deletedRows = [{ id: 1 }];
  mocks.deleteWhere = undefined;
  mocks.visibleCondition = sql.raw('"business_files"."visibility_marker" = true');
});

describe('removeBusinessFile', () => {
  it('deletes only after applying the owning business object visibility condition', async () => {
    await expect(removeBusinessFile('wiki_doc', 6, 'file-id')).resolves.toEqual({ id: 1 });
    expect(mocks.deleteWhere).toBeDefined();
    expect(new PgDialect({ casing: 'snake_case' }).sqlToQuery(mocks.deleteWhere!).sql).toContain(
      '"business_files"."visibility_marker"',
    );
  });

  it('returns 404 instead of silently succeeding when the attachment is not visible or missing', async () => {
    mocks.deletedRows = [];
    await expect(removeBusinessFile('wiki_doc', 6, 'hidden-file')).rejects.toMatchObject({
      status: 404,
      message: '业务附件不存在或无权移除',
    });
  });
});
