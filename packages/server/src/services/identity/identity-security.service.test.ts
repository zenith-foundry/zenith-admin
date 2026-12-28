import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HTTPException } from 'hono/http-exception';
import { SETTINGS_MODULES } from '@zenith/shared/settings';

vi.mock('../../db', () => {
  const db = {
    select: vi.fn(),
    insert: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    transaction: vi.fn(async (callback: (tx: typeof db) => unknown) => callback(db)),
  };
  return { db };
});
vi.mock('../../lib/context', () => ({
  currentUser: vi.fn(() => ({ userId: 5, username: 'user' })),
}));
vi.mock('../../lib/redis', () => ({
  default: {
    get: vi.fn(),
    set: vi.fn(),
    del: vi.fn(),
    incr: vi.fn(),
    expire: vi.fn(),
    getdel: vi.fn(),
  },
}));
vi.mock('../../lib/settings', async () => {
  const { SETTINGS_MODULES: modules } = await import('@zenith/shared/settings');
  return { getSettings: vi.fn(async () => modules.identitySecurity.schema.parse({})) };
});
vi.mock('../../lib/totp', () => ({
  buildTotpUri: vi.fn(() => 'otpauth://totp/test'),
  generateTotpSecret: vi.fn(() => 'JBSWY3DPEHPK3PXP'),
  verifyTotpStep: vi.fn(),
}));
vi.mock('../../lib/secret-crypto', () => ({
  decryptSecret: vi.fn(() => 'JBSWY3DPEHPK3PXP'),
  encryptSecret: vi.fn(() => 'encrypted-secret'),
  SecretDecryptError: class extends Error {},
}));
vi.mock('../../lib/ip-location', () => ({ lookupIpLocation: vi.fn(() => 'unknown') }));

import { db } from '../../db';
import redis from '../../lib/redis';
import { verifyTotpStep } from '../../lib/totp';
import {
  beginMfaEnrollment,
  consumeMfaChallenge,
  reserveMfaChallengeAttempt,
  shouldRequireMfa,
  verifyLoginTotp,
  verifyUserTotp,
} from './identity-security.service';

const dbMock = vi.mocked(db);

// oxlint-disable-next-line typescript/no-explicit-any
function createChain(result: unknown = []): any {
  const chain: Record<string, unknown> = {};
  for (const m of ['from', 'where', 'limit', 'orderBy', 'set', 'values', 'returning']) {
    chain[m] = vi.fn(() => chain);
  }
  chain.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
    Promise.resolve(result).then(resolve, reject);
  return chain;
}

function policy(overrides: Record<string, unknown> = {}) {
  return SETTINGS_MODULES.identitySecurity.schema.parse(overrides);
}

const baseUser = { id: 5, username: 'user', tenantId: null };

async function expectHttpError(fn: () => Promise<unknown>, status: number) {
  try {
    await fn();
    expect.unreachable('should have thrown');
  } catch (err) {
    expect(err).toBeInstanceOf(HTTPException);
    expect((err as HTTPException).status).toBe(status);
  }
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(verifyTotpStep).mockReturnValue(100);
});

describe('shouldRequireMfa（强制 MFA 对未绑定因子用户返回 enrollmentRequired）', () => {
  const requiredPolicy = policy({ mfa: { enabled: true, mode: 'required' } });

  it('required + 未绑定因子 → enrollmentRequired=true', async () => {
    dbMock.select.mockReturnValueOnce(createChain([]));
    const result = await shouldRequireMfa({
      user: baseUser,
      ip: '127.0.0.1',
      ua: 'ua',
      policy: requiredPolicy,
    });
    expect(result).toMatchObject({ required: true, enrollmentRequired: true, methods: ['totp'] });
  });

  it('required + 已绑定因子 → 普通 MFA 挑战', async () => {
    dbMock.select.mockReturnValueOnce(createChain([{ id: 1 }]));
    const result = await shouldRequireMfa({
      user: baseUser,
      ip: '127.0.0.1',
      ua: 'ua',
      policy: requiredPolicy,
    });
    expect(result).toMatchObject({ required: true, enrollmentRequired: false, methods: ['totp'] });
  });

  it('optional / off 不因策略强制，未绑定因子直接放行', async () => {
    dbMock.select.mockReturnValueOnce(createChain([]));
    expect(
      await shouldRequireMfa({
        user: baseUser,
        ip: '127.0.0.1',
        ua: 'ua',
        policy: policy({ mfa: { enabled: true, mode: 'optional' } }),
      }),
    ).toMatchObject({ required: false });

    expect(
      await shouldRequireMfa({
        user: baseUser,
        ip: '127.0.0.1',
        ua: 'ua',
        policy: policy({ mfa: { enabled: true, mode: 'off' } }),
      }),
    ).toMatchObject({ required: false });
  });
});

describe('verifyLoginTotp（enrollmentRequired 校验待启用因子并启用）', () => {
  const challenge = {
    userId: 5,
    username: 'user',
    tenantId: null,
    ip: '127.0.0.1',
    ua: 'ua',
    createdAt: Date.now(),
    expiresAt: Date.now() + 60_000,
    enrollmentRequired: true,
  };

  it('验证通过后启用 pending 因子', async () => {
    dbMock.select.mockReturnValueOnce(createChain([{ id: 11, status: 'pending', secretEncrypted: 'enc' }]));
    const updateChain = createChain([]);
    dbMock.update.mockReturnValueOnce(updateChain);
    await verifyLoginTotp(challenge, '123456');
    expect(verifyTotpStep).toHaveBeenCalledWith('123456', 'JBSWY3DPEHPK3PXP');
    expect(updateChain.set).toHaveBeenCalledWith(expect.objectContaining({ status: 'enabled', lastUsedStep: 100 }));
  });

  it('验证码错误或缺少 pending 因子时返回 400', async () => {
    vi.mocked(verifyTotpStep).mockReturnValueOnce(null);
    dbMock.select.mockReturnValueOnce(createChain([{ id: 11, status: 'pending', secretEncrypted: 'enc' }]));
    await expectHttpError(() => verifyLoginTotp(challenge, '000000'), 400);

    dbMock.select.mockReturnValueOnce(createChain([]));
    await expectHttpError(() => verifyLoginTotp(challenge, '123456'), 400);
  });
});

describe('beginMfaEnrollment', () => {
  it('仅 enrollmentRequired 挑战允许获取绑定密钥，并返回 TOTP 信息', async () => {
    vi.mocked(redis.get).mockResolvedValueOnce(
      JSON.stringify({
        userId: 5,
        username: 'user',
        tenantId: null,
        ip: '127.0.0.1',
        ua: 'ua',
        createdAt: Date.now(),
        expiresAt: Date.now() + 60_000,
        enrollmentRequired: true,
      }),
    );
    dbMock.select.mockReturnValueOnce(
      createChain([{ id: 5, username: 'user', email: 'u@example.com', status: 'enabled' }]),
    );
    dbMock.delete.mockReturnValueOnce(createChain([]));
    dbMock.insert.mockReturnValueOnce(createChain([{ id: 21 }]));
    const setup = await beginMfaEnrollment('challenge-1');
    expect(setup).toMatchObject({ factorId: 21, secret: 'JBSWY3DPEHPK3PXP', otpauthUrl: 'otpauth://totp/test' });
  });

  it('非绑定挑战拒绝', async () => {
    vi.mocked(redis.get).mockResolvedValueOnce(
      JSON.stringify({
        userId: 5,
        username: 'user',
        tenantId: null,
        ip: '127.0.0.1',
        ua: 'ua',
        createdAt: Date.now(),
        expiresAt: Date.now() + 60_000,
      }),
    );
    await expectHttpError(() => beginMfaEnrollment('challenge-2'), 400);
  });
});

describe('MFA 挑战尝试次数与原子消费', () => {
  const rawChallenge = JSON.stringify({
    userId: 5,
    username: 'user',
    tenantId: null,
    ip: '127.0.0.1',
    ua: 'ua',
    createdAt: Date.now(),
    expiresAt: Date.now() + 60_000,
  });

  it('第 6 次尝试立即销毁挑战并返回 429', async () => {
    vi.mocked(redis.get).mockResolvedValueOnce(rawChallenge);
    vi.mocked(redis.incr).mockResolvedValueOnce(6);
    await expectHttpError(() => reserveMfaChallengeAttempt('challenge-3'), 429);
    expect(redis.del).toHaveBeenCalledWith(
      expect.stringContaining('challenge-3'),
      expect.stringContaining('challenge-3:attempts'),
    );
  });

  it('首次尝试记录过期时间并继续校验', async () => {
    vi.mocked(redis.get).mockResolvedValueOnce(rawChallenge);
    vi.mocked(redis.incr).mockResolvedValueOnce(1);
    const challenge = await reserveMfaChallengeAttempt('challenge-4');
    expect(challenge.userId).toBe(5);
    expect(redis.expire).toHaveBeenCalledWith(expect.stringContaining('challenge-4:attempts'), 300);
  });

  it('consumeMfaChallenge 基于 GETDEL 原子消费', async () => {
    vi.mocked(redis.getdel).mockResolvedValueOnce(rawChallenge);
    await expect(consumeMfaChallenge('challenge-5')).resolves.toBe(true);
    vi.mocked(redis.getdel).mockResolvedValueOnce(null);
    await expect(consumeMfaChallenge('challenge-5')).resolves.toBe(false);
  });
});

describe('verifyUserTotp 防重放', () => {
  it('同一时间步已被使用时不更新成功并返回 400', async () => {
    dbMock.select.mockReturnValueOnce(createChain([{ id: 11, status: 'enabled', secretEncrypted: 'enc' }]));
    const updateChain = createChain([]);
    dbMock.update.mockReturnValueOnce(updateChain);
    await expectHttpError(() => verifyUserTotp(5, '123456'), 400);
    expect(updateChain.set).toHaveBeenCalledWith(expect.objectContaining({ lastUsedStep: 100 }));
  });
});
