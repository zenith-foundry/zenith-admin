import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const where = vi.fn(async () => undefined);
  const set = vi.fn(() => ({ where }));
  const update = vi.fn(() => ({ set }));
  return { where, set, update };
});

vi.mock('../../db', () => ({
  db: {
    update: mocks.update,
  },
}));

const { handleFeishuCallback } = await import('./directory-sync-callbacks.service');

function feishuSource(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    type: 'feishu',
    status: 'enabled',
    callbackToken: 'verification-token',
    callbackAesKey: null,
    ...overrides,
  } as never;
}

beforeEach(() => {
  mocks.where.mockClear();
  mocks.set.mockClear();
  mocks.update.mockClear();
});

describe('handleFeishuCallback', () => {
  it('rejects when callbackToken is not configured', async () => {
    await expect(
      handleFeishuCallback(feishuSource({ callbackToken: null }), {
        header: { event_type: 'contact.user.created' },
      }),
    ).resolves.toEqual({ status: 403, body: 'callback token not configured' });
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('rejects a missing or invalid verification token', async () => {
    await expect(
      handleFeishuCallback(feishuSource(), { header: { event_type: 'contact.user.created' } }),
    ).resolves.toEqual({ status: 403, body: 'invalid token' });
    await expect(
      handleFeishuCallback(feishuSource(), {
        token: 'wrong-token',
        header: { event_type: 'contact.user.created', token: 'wrong-token' },
      }),
    ).resolves.toEqual({ status: 403, body: 'invalid token' });
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('accepts a valid verification token and marks sync pending', async () => {
    await expect(
      handleFeishuCallback(feishuSource(), {
        token: 'verification-token',
        header: { event_type: 'contact.user.created', token: 'verification-token' },
      }),
    ).resolves.toEqual({ status: 200, body: {} });
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.where).toHaveBeenCalledTimes(1);
  });

  it('rejects plaintext events when an encrypt key is configured', async () => {
    await expect(
      handleFeishuCallback(feishuSource({ callbackAesKey: 'encrypt-key' }), {
        token: 'verification-token',
        header: { event_type: 'contact.user.created', token: 'verification-token' },
      }),
    ).resolves.toEqual({ status: 403, body: 'encrypted event required' });
    expect(mocks.update).not.toHaveBeenCalled();
  });
});
