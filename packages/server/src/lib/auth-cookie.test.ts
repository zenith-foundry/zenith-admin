import { describe, expect, it, vi } from 'vitest';
import { Hono, type Context } from 'hono';
import { signToken } from './jwt';
import { deliverAuthResult, deliverLoginResult, parkActiveRefreshCookie, refreshTokenUserId } from './auth-cookie';

vi.mock('../config', () => ({
  config: {
    jwtSecret: 'unit-test-auth-cookie-secret',
  },
}));

async function refreshTokenFor(userId: number, jti = `jti-${userId}`): Promise<string> {
  return signToken({ userId, username: `user${userId}`, type: 'refresh', tenantId: null, jti }, '30d');
}

function setCookies(res: Response): string[] {
  return res.headers.getSetCookie();
}

function buildApp(handler: (c: Context) => Response | Promise<Response>) {
  const app = new Hono();
  app.get('/', handler);
  return app;
}

describe('deliverAuthResult', () => {
  it('stores the refresh token in an HttpOnly SameSite=Lax cookie and strips it from browser JSON', async () => {
    const refreshToken = await refreshTokenFor(7);
    const app = buildApp((c) =>
      c.json(deliverAuthResult(c, 'admin', { user: { id: 7 }, token: { accessToken: 'access-1', refreshToken } })),
    );
    const res = await app.request('/');
    const body = await res.json();
    const cookies = setCookies(res);

    expect(body).toEqual({ user: { id: 7 }, token: { accessToken: 'access-1' } });
    expect(cookies.some((cookie) => cookie.startsWith(`zenith_rt=${refreshToken};`))).toBe(true);
    const activeCookie = cookies.find((cookie) => cookie.startsWith('zenith_rt='))!;
    expect(activeCookie).toContain('Max-Age=2592000');
    expect(activeCookie).toContain('Path=/api/auth');
    expect(activeCookie).toContain('HttpOnly');
    expect(activeCookie).toContain('SameSite=Lax');
    expect(activeCookie).not.toContain('Secure');
  });

  it('marks cookies Secure when the forwarded request protocol is https', async () => {
    const refreshToken = await refreshTokenFor(7);
    const app = buildApp((c) => c.json(deliverAuthResult(c, 'admin', { accessToken: 'access-1', refreshToken })));
    const res = await app.request('/', { headers: { 'x-forwarded-proto': 'https' } });
    expect(setCookies(res).some((cookie) => cookie.startsWith('zenith_rt=') && cookie.includes('Secure'))).toBe(true);
  });

  it('keeps the refresh token in the body for explicit body transport without setting a browser cookie', async () => {
    const refreshToken = await refreshTokenFor(7);
    const app = buildApp((c) =>
      c.json(deliverAuthResult(c, 'member', { member: { id: 7 }, token: { accessToken: 'access-1', refreshToken } })),
    );
    const res = await app.request('/', { headers: { 'x-zenith-auth-transport': 'body' } });
    const body = await res.json();

    expect(body).toEqual({ member: { id: 7 }, token: { accessToken: 'access-1', refreshToken } });
    expect(setCookies(res)).toEqual([]);
  });
});

describe('deliverLoginResult', () => {
  it('parks the current active cookie on account-add login and clears stale parked slots for the new user', async () => {
    const oldToken = await refreshTokenFor(1);
    const newToken = await refreshTokenFor(2);
    const app = buildApp(async (c) =>
      c.json(
        await deliverLoginResult(c, 'admin', {
          user: { id: 2 },
          token: { accessToken: 'access-2', refreshToken: newToken },
        }),
      ),
    );
    const res = await app.request('/', {
      headers: { cookie: `zenith_rt=${oldToken}`, 'x-zenith-account-add': '1' },
    });
    const body = await res.json();
    const cookies = setCookies(res);

    expect(body).toEqual({ user: { id: 2 }, token: { accessToken: 'access-2' } });
    expect(cookies.some((cookie) => cookie.startsWith(`zenith_rt_parked_1=${oldToken};`))).toBe(true);
    expect(cookies.some((cookie) => cookie.startsWith(`zenith_rt=${newToken};`))).toBe(true);
    expect(cookies.some((cookie) => cookie.startsWith('zenith_rt_parked_2=') && cookie.includes('Max-Age=0'))).toBe(
      true,
    );
  });

  it('does not park the previous cookie on a regular login', async () => {
    const oldToken = await refreshTokenFor(1);
    const newToken = await refreshTokenFor(2);
    const app = buildApp(async (c) =>
      c.json(await deliverLoginResult(c, 'admin', { token: { accessToken: 'access-2', refreshToken: newToken } })),
    );
    const res = await app.request('/', { headers: { cookie: `zenith_rt=${oldToken}` } });
    const cookies = setCookies(res);

    expect(cookies.some((cookie) => cookie.startsWith('zenith_rt_parked_1='))).toBe(false);
    expect(cookies.some((cookie) => cookie.startsWith(`zenith_rt=${newToken};`))).toBe(true);
  });
});

describe('parkActiveRefreshCookie', () => {
  it('moves the active cookie to the operator parked slot and clears the active slot', async () => {
    const token = await refreshTokenFor(5);
    const app = buildApp(async (c) => c.json({ parked: await parkActiveRefreshCookie(c, 5) }));
    const res = await app.request('/', { headers: { cookie: `zenith_rt=${token}` } });
    const cookies = setCookies(res);

    expect(await res.json()).toEqual({ parked: true });
    expect(cookies.some((cookie) => cookie.startsWith(`zenith_rt_parked_5=${token};`))).toBe(true);
    expect(cookies.some((cookie) => cookie.startsWith('zenith_rt=') && cookie.includes('Max-Age=0'))).toBe(true);
  });

  it('refuses to park a cookie owned by another user', async () => {
    const token = await refreshTokenFor(5);
    const app = buildApp(async (c) => c.json({ parked: await parkActiveRefreshCookie(c, 9) }));
    const res = await app.request('/', { headers: { cookie: `zenith_rt=${token}` } });

    expect(await res.json()).toEqual({ parked: false });
    expect(setCookies(res)).toEqual([]);
  });
});

describe('refreshTokenUserId', () => {
  it('only accepts refresh tokens (not access tokens)', async () => {
    const refreshToken = await refreshTokenFor(3);
    const accessToken = await signToken(
      { userId: 3, username: 'user3', roles: [], tenantId: null, jti: 'access-jti' },
      '2h',
    );
    expect(await refreshTokenUserId(refreshToken)).toBe(3);
    expect(await refreshTokenUserId(accessToken)).toBeNull();
    expect(await refreshTokenUserId('not-a-token')).toBeNull();
  });
});
