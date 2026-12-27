import { describe, expect, it } from 'vitest';
import { getActiveTunnelProxyBaseUrl, startHostAgentTunnelService } from './host-agent-tunnel';

const TOKEN = 'tunnel-test-token';

function auth(token = TOKEN) {
  return { authorization: `Bearer ${token}` };
}

describe('host agent outbound tunnel service', () => {
  it('forwards proxy requests through long poll and streams results back', async () => {
    const service = await startHostAgentTunnelService({
      host: '127.0.0.1',
      port: 0,
      proxyPort: 0,
      pollTimeoutMs: 2000,
      verifyToken: async (hostId, token) => hostId === 7 && token === TOKEN,
    });
    try {
      expect(getActiveTunnelProxyBaseUrl(7)).toBe(service.proxyBaseUrl(7));
      const proxyPromise = fetch(`${service.proxyBaseUrl(7)}/v1/echo?x=1`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ hello: 'tunnel' }),
      });
      await new Promise((resolve) => setTimeout(resolve, 30));
      const poll = await fetch(`${service.tunnelUrl}/tunnel/7/next`, { headers: auth() });
      expect(poll.status).toBe(200);
      const envelope = (await poll.json()) as {
        id: string;
        method: string;
        path: string;
        headers: Record<string, string>;
        bodyBase64: string;
      };
      expect(envelope.method).toBe('POST');
      expect(envelope.path).toBe('/v1/echo?x=1');
      expect(envelope.headers['content-type']).toBe('application/json');
      expect(Buffer.from(envelope.bodyBase64, 'base64').toString('utf8')).toBe('{"hello":"tunnel"}');

      const result = await fetch(`${service.tunnelUrl}/tunnel/7/result/${envelope.id}`, {
        method: 'POST',
        headers: {
          ...auth(),
          'x-tunnel-status': '201',
          'x-tunnel-headers': encodeURIComponent(JSON.stringify({ 'content-type': 'application/json' })),
        },
        body: JSON.stringify({ ok: true }),
      });
      expect(result.status).toBe(200);
      const proxied = await proxyPromise;
      expect(proxied.status).toBe(201);
      expect(proxied.headers.get('content-type')).toBe('application/json');
      expect(await proxied.json()).toEqual({ ok: true });
    } finally {
      await service.close();
    }
    expect(getActiveTunnelProxyBaseUrl(7)).toBeNull();
  });

  it('revokes active long polls and rejects rotated tokens', async () => {
    let accepted = TOKEN;
    const service = await startHostAgentTunnelService({
      host: '127.0.0.1',
      port: 0,
      proxyPort: 0,
      pollTimeoutMs: 100,
      verifyToken: async (hostId, token) => hostId === 7 && token === accepted,
    });
    try {
      const pendingPoll = fetch(`${service.tunnelUrl}/tunnel/7/next`, { headers: auth() });
      let waiting = false;
      for (let attempt = 0; attempt < 100 && !waiting; attempt += 1) {
        const res = await fetch(`${service.tunnelUrl}/tunnel/7/status`, { headers: auth() });
        const payload = (await res.json()) as { waiters?: number };
        waiting = (payload.waiters ?? 0) > 0;
        if (!waiting) await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(waiting).toBe(true);
      accepted = 'rotated-token';
      service.revokeHost(7);
      const polled = await pendingPoll;
      expect(polled.status).toBe(204);

      const oldToken = await fetch(`${service.tunnelUrl}/tunnel/7/next`, { headers: auth(TOKEN) });
      expect(oldToken.status).toBe(401);
      const rotated = await fetch(`${service.tunnelUrl}/tunnel/7/next`, { headers: auth('rotated-token') });
      expect(rotated.status).toBe(204);

      const status = await fetch(`${service.tunnelUrl}/tunnel/7/status`, { headers: auth('rotated-token') });
      expect(await status.json()).toMatchObject({ connected: true, queued: 0, pending: 0 });

      const pendingProxy = fetch(`${service.proxyBaseUrl(7)}/v1/health`);
      let proxyQueued = false;
      for (let attempt = 0; attempt < 100 && !proxyQueued; attempt += 1) {
        const res = await fetch(`${service.tunnelUrl}/tunnel/7/status`, { headers: auth('rotated-token') });
        const payload = (await res.json()) as { pending?: number };
        proxyQueued = (payload.pending ?? 0) > 0;
        if (!proxyQueued) await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(proxyQueued).toBe(true);
      service.revokeHost(7);
      const proxied = await pendingProxy;
      expect(proxied.status).toBe(503);
    } finally {
      await service.close();
    }
  });
});
