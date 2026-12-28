import { PgDialect } from 'drizzle-orm/pg-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findChannelByPathPrefix, resolveEffectivelyEnabledChannelIds } from './cms-channel-visibility.service';

const where = vi.hoisted(() => vi.fn());
vi.mock('../../db', () => ({ db: { select: () => ({ from: () => ({ where }) }) } }));

describe('CMS effective channel visibility', () => {
  it('requires the channel and every ancestor to be enabled', () => {
    const rows = [
      { id: 1, parentId: 0, status: 'enabled' as const },
      { id: 2, parentId: 1, status: 'enabled' as const },
      { id: 3, parentId: 2, status: 'disabled' as const },
      { id: 4, parentId: 3, status: 'enabled' as const },
      { id: 5, parentId: 99, status: 'enabled' as const },
    ];
    expect(resolveEffectivelyEnabledChannelIds(rows)).toEqual(new Set([1, 2]));
  });

  it('fails closed on parent cycles', () => {
    expect(
      resolveEffectivelyEnabledChannelIds([
        { id: 1, parentId: 2, status: 'enabled' },
        { id: 2, parentId: 1, status: 'enabled' },
      ]),
    ).toEqual(new Set());
  });
});

describe('CMS detail channel lookup', () => {
  beforeEach(() => {
    where.mockReset();
  });

  it('queries all four candidate paths in one statement and prefers the longest enabled match', async () => {
    const parent = { id: 1, path: 'news' };
    const child = { id: 2, path: 'news/2026' };
    where.mockResolvedValueOnce([parent, child]).mockResolvedValueOnce([
      { id: parent.id, parentId: 0, status: 'enabled' },
      { id: child.id, parentId: parent.id, status: 'enabled' },
    ]);

    await expect(findChannelByPathPrefix(7, 'news/2026/12/28')).resolves.toBe(child);
    expect(where).toHaveBeenCalledTimes(2); // One candidate lookup plus one visibility lookup.
    const { params } = new PgDialect().sqlToQuery(where.mock.calls[0][0]);
    expect(params).toEqual([7, 'enabled', 'news/2026/12/28', 'news/2026/12', 'news/2026', 'news']);
  });

  it('falls back when a longer match has a disabled ancestor', async () => {
    const parent = { id: 1, path: 'news' };
    const disabledDescendant = { id: 3, path: 'news/2026/12' };
    where.mockResolvedValueOnce([disabledDescendant, parent]).mockResolvedValueOnce([
      { id: parent.id, parentId: 0, status: 'enabled' },
      { id: 2, parentId: parent.id, status: 'disabled' },
      { id: disabledDescendant.id, parentId: 2, status: 'enabled' },
    ]);

    await expect(findChannelByPathPrefix(7, 'news/2026/12/28')).resolves.toBe(parent);
  });

  it('skips loading channel visibility when no candidate matches', async () => {
    where.mockResolvedValueOnce([]);

    await expect(findChannelByPathPrefix(7, 'news/2026/12/28')).resolves.toBeNull();
    expect(where).toHaveBeenCalledTimes(1);
  });
});
