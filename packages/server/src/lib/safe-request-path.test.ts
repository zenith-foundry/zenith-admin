import { describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import { maskedRequestPath, safeRequestPath, safeRequestTarget, safeRequestUrl } from './safe-request-path';

describe('safe request path before routing', () => {
  it('redacts path credentials even if middleware rejects before handler', async () => {
    const app = new Hono();
    app.use('*', async (c) => c.text(safeRequestPath(c)));
    app.get('/api/public/link/:token', (c) => c.text('secret'));
    expect(await (await app.request('/api/public/link/private-token')).text()).toBe('/api/public/link/{token}');
    expect(await (await app.request('/api/random/private-token')).text()).toBe('/api/[unmatched]');
  });

  it('keeps normal path ids for logs but masks credential path params and query secrets', async () => {
    const app = new Hono();
    app.use('*', async (c) =>
      c.json({
        masked: maskedRequestPath(c),
        target: safeRequestTarget(c),
        url: safeRequestUrl(c),
      }),
    );
    app.get('/api/probe/:id', (c) => c.json({}));
    app.get('/api/ai/public/chat/:token', (c) => c.json({}));
    app.get('/api/files/:id/content', (c) => c.json({}));

    const normal = (await (await app.request('/api/probe/7?token=secret&page=2')).json()) as Record<string, string>;
    expect(normal).toEqual({
      masked: '/api/probe/7',
      target: '/api/probe/7?token=***&page=2',
      url: 'http://localhost/api/probe/7?token=***&page=2',
    });

    const token = (await (await app.request('/api/ai/public/chat/private-token?code=abc')).json()) as Record<
      string,
      string
    >;
    expect(token).toEqual({
      masked: '/api/ai/public/chat/{token}',
      target: '/api/ai/public/chat/{token}?code=***',
      url: 'http://localhost/api/ai/public/chat/{token}?code=***',
    });
    expect(JSON.stringify(token)).not.toContain('private-token');
    expect(JSON.stringify(token)).not.toContain('abc');
  });
});
