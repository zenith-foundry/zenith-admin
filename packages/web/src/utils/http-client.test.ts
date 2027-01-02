import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpClient, takeAuthInvalidatedReason } from './http-client';
import { clearAccessToken, getAccessToken, setAccessToken } from './auth-session';
import { showRequestErrorToast } from './request-toast';

vi.mock('./request-toast', () => ({ showRequestErrorToast: vi.fn(), showRequestWarningToast: vi.fn() }));

const fetchMock = vi.fn<typeof fetch>();

describe('HttpClient session generations', () => {
  it('rejects a late response after changing identity', async () => {
    let scope = 'A';
    let resolve!: (response: Response) => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((r) => {
          resolve = r;
        }),
    );
    const client = new HttpClient({
      baseUrl: '',
      tokenKey: 'access-token',
      refreshTokenKey: 'refresh-token',
      refreshPath: '/refresh',
      loginUrl: () => '/login',
      sessionScope: () => scope,
    });
    const request = client.get('/private');
    scope = 'B';
    resolve(Response.json({ code: 0, data: { owner: 'A' } }));
    await expect(request).rejects.toMatchObject({ name: 'AbortError' });
  });
});
const headerForms = [
  { name: 'object', create: (values: Record<string, string>): HeadersInit => ({ ...values }) },
  { name: 'Headers', create: (values: Record<string, string>): HeadersInit => new Headers(values) },
  { name: 'tuples', create: (values: Record<string, string>): HeadersInit => Object.entries(values) },
];

function createClient(tokenKey = 'access-token') {
  return new HttpClient({
    baseUrl: '',
    tokenKey,
    refreshTokenKey: 'refresh-token',
    refreshPath: '/refresh',
    loginUrl: () => '/login',
  });
}

function sentOptions(index = 0): RequestInit {
  const options = fetchMock.mock.calls[index]?.[1];
  expect(options).toBeDefined();
  return options!;
}

function storedValues(): string[] {
  const values: string[] = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (key) values.push(localStorage.getItem(key) ?? '');
  }
  return values;
}

beforeEach(() => {
  localStorage.clear();
  clearAccessToken('access-token');
  clearAccessToken('member-token');
  vi.mocked(showRequestErrorToast).mockReset();
  fetchMock.mockReset().mockImplementation(async () => Response.json({ code: 0, message: 'ok', data: null }));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

class TestHttpClient extends HttpClient {
  invalidateAuthentication(): void {
    this.clearAuthAndRedirect();
  }
}

describe('HttpClient unauthorized handling', () => {
  it('clears in-memory credentials and delegates navigation to the host callback', () => {
    const onUnauthorized = vi.fn();
    setAccessToken('access-token', 'access');
    const client = new TestHttpClient({
      baseUrl: '',
      tokenKey: 'access-token',
      refreshTokenKey: 'refresh-token',
      refreshPath: '/refresh',
      loginUrl: () => '/login',
      onUnauthorized,
    });

    client.invalidateAuthentication();

    expect(getAccessToken('access-token')).toBeNull();
    expect(localStorage.getItem('access-token')).toBeNull();
    expect(localStorage.getItem('refresh-token')).toBeNull();
    expect(storedValues()).not.toContain('access');
    expect(onUnauthorized).toHaveBeenCalledOnce();
  });

  it('refreshes through an HttpOnly cookie and retries after a later login', async () => {
    const onUnauthorized = vi.fn();
    const client = new HttpClient({
      baseUrl: '',
      tokenKey: 'access-token',
      refreshTokenKey: 'refresh-token',
      refreshPath: '/refresh',
      loginUrl: () => '/login',
      onUnauthorized,
    });
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ code: 400, message: '缺少 refreshToken' }, { status: 400 }));
    await expect(client.fetchRaw('/resource')).resolves.toBeNull();
    expect(onUnauthorized).toHaveBeenCalledOnce();

    setAccessToken('access-token', 'second-login');
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ code: 0, data: { accessToken: 'renewed' } }));
    expect((await client.fetchRaw('/resource'))?.ok).toBe(true);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      '/resource',
      '/refresh',
      '/resource',
      '/refresh',
      '/resource',
    ]);
    expect(getAccessToken('access-token')).toBe('renewed');
    expect(localStorage.getItem('access-token')).toBeNull();
    expect(localStorage.getItem('refresh-token')).toBeNull();
    expect(storedValues()).not.toContain('renewed');
    for (const index of [1, 3]) {
      expect(sentOptions(index).credentials).toBe('include');
      expect(sentOptions(index).body).toBe('{}');
    }
  });

  it.each(['request', 'fetchRaw'] as const)('keeps new credentials when %s parses a late retry 401', async (method) => {
    let startReading!: () => void;
    let finishReading!: (detail: null) => void;
    const reading = new Promise<void>((resolve) => {
      startReading = resolve;
    });
    const lateDetail = new Promise<null>((resolve) => {
      finishReading = resolve;
    });
    class Late401Client extends HttpClient {
      protected override async readInvalidation(response: Response) {
        if (response.headers.has('X-Test-Late')) {
          startReading();
          return lateDetail;
        }
        return super.readInvalidation(response);
      }
    }
    setAccessToken('access-token', 'first-login');
    const onUnauthorized = vi.fn();
    const client = new Late401Client({
      baseUrl: '',
      tokenKey: 'access-token',
      refreshTokenKey: 'refresh-token',
      refreshPath: '/refresh',
      loginUrl: () => '/login',
      onUnauthorized,
    });
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ code: 0, data: { accessToken: 'renewed' } }))
      .mockResolvedValueOnce(new Response(null, { status: 401, headers: { 'X-Test-Late': '1' } }));
    const result = client[method]('/resource');
    await reading;
    setAccessToken('access-token', 'second-login');
    finishReading(null);

    await expect(result).rejects.toMatchObject({ name: 'AbortError' });
    expect(getAccessToken('access-token')).toBe('second-login');
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('reuses the rotated token when a concurrent request receives a delayed first 401', async () => {
    const client = createClient();
    setAccessToken('access-token', 'old-token');
    let rejectOldAccess!: (response: Response) => void;
    const delayed401 = new Promise<Response>((resolve) => {
      rejectOldAccess = resolve;
    });
    fetchMock
      .mockReturnValueOnce(delayed401)
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ code: 0, data: { accessToken: 'new-token' } }));

    const delayed = client.fetchRaw('/delayed');
    await expect(client.get('/fast')).resolves.toMatchObject({ code: 0 });
    rejectOldAccess(new Response(null, { status: 401 }));
    expect((await delayed)?.ok).toBe(true);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/delayed', '/fast', '/refresh', '/fast', '/delayed']);
    expect(new Headers(sentOptions(4).headers).get('authorization')).toBe('Bearer new-token');
  });
});

describe('HttpClient retry metadata', () => {
  it.each([
    [425, 'idempotency_in_progress'],
    [503, 'command_timeout'],
    [409, 'idempotency_key_conflict'],
  ])('preserves Retry-After metadata for command status %i', async (status, reason) => {
    fetchMock
      .mockReset()
      .mockResolvedValueOnce(
        Response.json(
          { code: status, message: '命令暂不可重试', data: null, reason },
          { status, headers: status === 409 ? undefined : { 'Retry-After': '2' } },
        ),
      );
    const result = await createClient().post('/resource', {});
    expect(result).toMatchObject({ code: status, message: '命令暂不可重试', data: null, reason });
    if (status === 409) expect('retryAfterSeconds' in result).toBe(false);
    else expect(result).toMatchObject({ retryAfterSeconds: 2 });
  });
});

describe('HttpClient business error metadata', () => {
  it('marks non-silent business errors reported with request id and toasts once', async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({ code: 400, message: '参数错误', data: null }, { headers: { 'X-Request-Id': 'req-business-1' } }),
    );
    const result = await createClient().post('/resource', {});
    expect(result).toMatchObject({
      code: 400,
      message: '参数错误',
      reported: true,
      requestId: 'req-business-1',
    });
    expect(showRequestErrorToast).toHaveBeenCalledOnce();
    expect(showRequestErrorToast).toHaveBeenCalledWith('参数错误', 'req-business-1');
  });

  it('keeps silent business errors unreported and does not toast', async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({ code: 400, message: '参数错误', data: null }, { headers: { 'X-Request-Id': 'req-silent-1' } }),
    );
    const result = await createClient().post('/resource', {}, { silent: true });
    expect(result).toMatchObject({ code: 400, requestId: 'req-silent-1' });
    expect(result.reported).toBeUndefined();
    expect(showRequestErrorToast).not.toHaveBeenCalled();
  });
});

describe.each(['request', 'fetchRaw'] as const)('HttpClient.%s headers', (method) => {
  it.each(headerForms)('accepts $name headers without mutating the input', async ({ create }) => {
    setAccessToken('access-token', 'current-token');
    const headers = create({ 'Idempotency-Key': 'intent-0001', 'X-Trace': 'trace-1' });
    const original = Array.from(new Headers(headers));

    await createClient()[method]('/resource', { method: 'POST', body: '{}', headers });

    expect(Object.fromEntries(new Headers(sentOptions().headers))).toEqual({
      authorization: 'Bearer current-token',
      'content-type': 'application/json',
      'idempotency-key': 'intent-0001',
      'x-trace': 'trace-1',
    });
    expect(sentOptions().credentials).toBe('include');
    expect(Array.from(new Headers(headers))).toEqual(original);
  });

  it('overrides the default content type without a case-sensitive duplicate', async () => {
    await createClient()[method]('/resource', {
      method: 'POST',
      body: 'plain text',
      headers: { 'content-type': 'text/plain' },
    });
    expect(new Headers(sentOptions().headers).get('content-type')).toBe('text/plain');
  });

  it('uses only the configured account token, regardless of caller header casing', async () => {
    setAccessToken('access-token', 'admin-token');
    setAccessToken('member-token', 'member-token');
    await createClient('member-token')[method]('/resource', {
      headers: { Authorization: 'Bearer snapshot-1', authorization: 'Bearer snapshot-2' },
    });
    expect(new Headers(sentOptions().headers).get('authorization')).toBe('Bearer member-token');
  });

  it('does not retain caller credentials when the configured account is logged out', async () => {
    await createClient()[method]('/resource', { headers: { Authorization: 'Bearer snapshot' } });
    expect(new Headers(sentOptions().headers).has('authorization')).toBe(false);
  });

  it('rebuilds authentication after refresh while preserving business headers and body', async () => {
    setAccessToken('access-token', 'old-token');
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ code: 0, data: { accessToken: 'new-token' } }));
    const headers = new Headers({ authorization: 'Bearer caller-snapshot', 'Idempotency-Key': 'intent-0001' });
    const body = JSON.stringify({ amount: 100 });

    await createClient()[method]('/resource', { method: 'POST', body, headers });

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/resource', '/refresh', '/resource']);
    expect(new Headers(sentOptions(0).headers).get('authorization')).toBe('Bearer old-token');
    expect(new Headers(sentOptions(2).headers).get('authorization')).toBe('Bearer new-token');
    for (const index of [0, 2]) {
      expect(new Headers(sentOptions(index).headers).get('idempotency-key')).toBe('intent-0001');
      expect(sentOptions(index).body).toBe(body);
    }
    expect(headers.get('authorization')).toBe('Bearer caller-snapshot');
  });

  it.each([undefined, 'multipart/form-data', 'application/json'])(
    'lets FormData generate its boundary with caller content type %s',
    async (contentType) => {
      const body = new FormData();
      body.append('description', 'upload');
      const headers = new Headers({ 'X-Upload': 'upload-1' });
      if (contentType) headers.set('Content-Type', contentType);

      await createClient()[method]('/upload', { method: 'POST', body, headers });

      expect(sentOptions().body).toBe(body);
      expect(new Headers(sentOptions().headers).has('content-type')).toBe(false);
      expect(new Headers(sentOptions().headers).get('x-upload')).toBe('upload-1');
      const outgoing = new Request('https://api.test/upload', sentOptions());
      expect(outgoing.headers.get('content-type')).toMatch(/^multipart\/form-data; boundary=.+/);
      expect((await outgoing.formData()).get('description')).toBe('upload');
      expect(headers.get('content-type')).toBe(contentType ?? null);
    },
  );

  it('sends the configured client kind on every request, including the refresh call', async () => {
    setAccessToken('access-token', 'old-token');
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ code: 0, data: { accessToken: 'new-token' } }));
    const client = new HttpClient({
      baseUrl: '',
      tokenKey: 'access-token',
      refreshTokenKey: 'refresh-token',
      refreshPath: '/refresh',
      loginUrl: () => '/login',
      clientKind: () => 'desktop',
    });

    await client[method]('/resource');

    expect(fetchMock.mock.calls.map(([, options]) => new Headers(options?.headers).get('x-zenith-client'))).toEqual([
      'desktop',
      'desktop',
      'desktop',
    ]);
  });

  it('keeps the first 401 revocation reason and the kicked username for the login page when refresh is rejected', async () => {
    setAccessToken('access-token', `h.${btoa(JSON.stringify({ username: 'alice', jti: 'j1' })).replace(/=+$/, '')}.s`);
    fetchMock
      .mockResolvedValueOnce(
        Response.json(
          { code: 401, message: '您的账号已在其他设备登录，当前会话已退出', data: null, reason: 'concurrent-login' },
          { status: 401 },
        ),
      )
      .mockResolvedValueOnce(
        Response.json({ code: 401, message: '登录状态已失效，请重新登录', data: null }, { status: 401 }),
      );
    const onUnauthorized = vi.fn();
    const client = new HttpClient({
      baseUrl: '',
      tokenKey: 'access-token',
      refreshTokenKey: 'refresh-token',
      refreshPath: '/refresh',
      loginUrl: () => '/login',
      onUnauthorized,
    });

    // request 路径在认证失效后以 abortSubmit 中止调用链（抛出）；fetchRaw 返回 null
    await client[method]('/resource', { silent: true }).catch(() => undefined);

    expect(onUnauthorized).toHaveBeenCalledOnce();
    expect(takeAuthInvalidatedReason()).toEqual({
      reason: 'concurrent-login',
      message: '您的账号已在其他设备登录，当前会话已退出',
      username: 'alice',
    });
    expect(takeAuthInvalidatedReason()).toBeNull();
  });
});
