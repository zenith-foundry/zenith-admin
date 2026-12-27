import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db } from '../db';
import { opsHosts } from '../db/schema';
import { withSystemDbScope } from '../db/scope';
import { decryptSecret } from './secret-crypto';
import logger from './logger';

interface TunnelRequest {
  id: string;
  method: string;
  path: string;
  headers: Record<string, string>;
  bodyBase64: string;
}

interface PendingProxyResponse {
  res: ServerResponse;
  timer: NodeJS.Timeout;
}

interface TunnelWaiter {
  token: string;
  deliver: (request: TunnelRequest | null) => void;
}

interface HostTunnelState {
  queued: TunnelRequest[];
  nextWaiters: TunnelWaiter[];
  pending: Map<string, PendingProxyResponse>;
  connected: boolean;
}

export interface TunnelServiceOptions {
  host?: string;
  port: number;
  proxyHost?: string;
  proxyPort?: number;
  verifyToken?: (hostId: number, token: string) => Promise<boolean>;
  pollTimeoutMs?: number;
}

export interface TunnelServiceHandle {
  readonly port: number;
  readonly proxyPort: number;
  readonly tunnelUrl: string;
  proxyBaseUrl(hostId: number): string;
  /** 断开指定主机的活跃隧道并拒绝在途请求（凭证轮换 / 停用 / 删除） */
  revokeHost(hostId: number): void;
  close(): Promise<void>;
}

let activeService: TunnelServiceHandle | null = null;

export function getActiveTunnelProxyBaseUrl(hostId: number): string | null {
  return activeService ? activeService.proxyBaseUrl(hostId) : null;
}

/** 吊销指定主机的出站隧道连接；凭证变更后旧轮询立即失效 */
export function revokeHostAgentTunnel(hostId: number): void {
  activeService?.revokeHost(hostId);
}

async function defaultVerifyToken(hostId: number, token: string): Promise<boolean> {
  return withSystemDbScope('host-agent-tunnel-auth', async () => {
    const rows = await db.select().from(opsHosts).where(eq(opsHosts.id, hostId)).limit(1);
    const row = rows[0];
    if (!row || !row.enabled || row.transport !== 'agent' || !row.agentTokenEncrypted) return false;
    const expected = decryptSecret(row.agentTokenEncrypted);
    if (!expected) return false;
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(token, 'utf8');
    return a.length === b.length && timingSafeEqual(a, b);
  });
}

function readBody(req: IncomingMessage, limit = 128 * 1024 * 1024): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > limit) {
        reject(new Error('Tunnel request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function bearer(req: IncomingMessage): string | null {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return null;
  return header.slice('Bearer '.length).trim();
}

function writeJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('content-length', Buffer.byteLength(body));
  res.end(body);
}

export async function startHostAgentTunnelService(options: TunnelServiceOptions): Promise<TunnelServiceHandle> {
  const host = options.host ?? '127.0.0.1';
  const proxyHost = options.proxyHost ?? '127.0.0.1';
  const verifyToken = options.verifyToken ?? defaultVerifyToken;
  const pollTimeoutMs = options.pollTimeoutMs ?? 25_000;
  const states = new Map<number, HostTunnelState>();
  const getState = (hostId: number) => {
    let state = states.get(hostId);
    if (!state) {
      state = { queued: [], nextWaiters: [], pending: new Map(), connected: false };
      states.set(hostId, state);
    }
    return state;
  };

  const dispatch = async (hostId: number, state: HostTunnelState, request: TunnelRequest): Promise<void> => {
    while (state.nextWaiters.length > 0) {
      const waiter = state.nextWaiters.shift()!;
      if (await verifyToken(hostId, waiter.token)) {
        waiter.deliver(request);
        return;
      }
      waiter.deliver(null);
    }
    state.queued.push(request);
  };

  const controlServer = http.createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://tunnel.local');
      const pollMatch = /^\/tunnel\/(\d+)\/next$/.exec(url.pathname);
      const resultMatch = /^\/tunnel\/(\d+)\/result\/([A-Za-z0-9-]+)$/.exec(url.pathname);
      const statusMatch = /^\/tunnel\/(\d+)\/status$/.exec(url.pathname);
      if (!pollMatch && !resultMatch && !statusMatch) {
        writeJson(res, 404, { error: 'Not found' });
        return;
      }
      const hostId = Number((pollMatch ?? resultMatch ?? statusMatch)![1]);
      const token = bearer(req);
      if (!token || !(await verifyToken(hostId, token))) {
        writeJson(res, 401, { error: 'Invalid Host Agent tunnel credentials' });
        return;
      }
      const state = getState(hostId);
      if (statusMatch) {
        writeJson(res, 200, {
          connected: state.connected,
          waiters: state.nextWaiters.length,
          queued: state.queued.length,
          pending: state.pending.size,
        });
        return;
      }
      if (pollMatch && req.method === 'GET') {
        state.connected = true;
        const existing = state.queued.shift();
        if (existing) {
          writeJson(res, 200, existing);
          return;
        }
        let waiter: TunnelWaiter;
        const timer = setTimeout(() => {
          const index = state.nextWaiters.indexOf(waiter);
          if (index >= 0) state.nextWaiters.splice(index, 1);
          res.statusCode = 204;
          res.end();
        }, pollTimeoutMs);
        waiter = {
          token,
          deliver: (request) => {
            clearTimeout(timer);
            if (!res.writableEnded && !res.destroyed) {
              if (request) writeJson(res, 200, request);
              else {
                res.statusCode = 204;
                res.end();
              }
            }
          },
        };
        state.nextWaiters.push(waiter);
        res.on('close', () => {
          clearTimeout(timer);
          const index = state.nextWaiters.indexOf(waiter);
          if (index >= 0) state.nextWaiters.splice(index, 1);
        });
        return;
      }
      if (resultMatch && req.method === 'POST') {
        const requestId = resultMatch[2]!;
        const pending = state.pending.get(requestId);
        if (!pending) {
          writeJson(res, 404, { error: 'Unknown tunnel request' });
          req.resume();
          return;
        }
        state.pending.delete(requestId);
        clearTimeout(pending.timer);
        const status = Number(req.headers['x-tunnel-status'] ?? 502);
        pending.res.statusCode = Number.isFinite(status) ? status : 502;
        const rawHeaders = req.headers['x-tunnel-headers'];
        if (typeof rawHeaders === 'string' && rawHeaders) {
          try {
            const parsed = JSON.parse(decodeURIComponent(rawHeaders)) as Record<string, string | string[]>;
            for (const [key, value] of Object.entries(parsed)) {
              const lower = key.toLowerCase();
              if (lower === 'connection' || lower === 'transfer-encoding' || lower === 'content-length') continue;
              pending.res.setHeader(key, value);
            }
          } catch {
            /* malformed headers -> empty */
          }
        }
        req.on('end', () => {
          if (!pending.res.writableEnded) pending.res.end();
        });
        req.on('error', () => pending.res.destroy());
        pending.res.flushHeaders?.();
        req.pipe(pending.res);
        if (req.readableEnded && !pending.res.writableEnded) pending.res.end();
        res.statusCode = 200;
        res.end('ok');
        return;
      }
      writeJson(res, 405, { error: 'Method not allowed' });
    })().catch((error) => {
      if (!res.headersSent) writeJson(res, 500, { error: error instanceof Error ? error.message : String(error) });
      else res.destroy();
    });
  });

  const proxyServer = http.createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://tunnel-proxy.local');
      const match = /^\/t\/(\d+)(\/.*)$/.exec(url.pathname);
      if (!match) {
        writeJson(res, 404, { error: 'Invalid tunnel proxy path' });
        return;
      }
      const hostId = Number(match[1]);
      const forwardPath = `${match[2]}${url.search}`;
      const method = req.method ?? 'GET';
      const headers: Record<string, string> = {};
      for (const [key, value] of Object.entries(req.headers)) {
        if (value === undefined) continue;
        if (key === 'host' || key === 'connection' || key === 'content-length' || key === 'transfer-encoding') continue;
        headers[key] = Array.isArray(value) ? value.join(', ') : value;
      }
      const body = await readBody(req);
      const state = getState(hostId);
      const id = randomUUID();
      const timer = setTimeout(() => {
        const pending = state.pending.get(id);
        if (!pending) return;
        state.pending.delete(id);
        writeJson(pending.res, 504, { error: 'Host Agent tunnel request timed out' });
      }, 120_000);
      state.pending.set(id, { res, timer });
      const tunnelRequest: TunnelRequest = {
        id,
        method,
        path: forwardPath,
        headers,
        bodyBase64: body.toString('base64'),
      };
      await dispatch(hostId, state, tunnelRequest);
      res.on('close', () => {
        const pending = state.pending.get(id);
        if (pending) {
          clearTimeout(pending.timer);
          state.pending.delete(id);
        }
      });
    })().catch((error) => {
      if (!res.headersSent) writeJson(res, 502, { error: error instanceof Error ? error.message : String(error) });
      else res.destroy();
    });
  });

  await new Promise<void>((resolve, reject) => {
    controlServer.once('error', reject);
    controlServer.listen(options.port, host, () => {
      controlServer.removeListener('error', reject);
      resolve();
    });
  });
  await new Promise<void>((resolve, reject) => {
    proxyServer.once('error', reject);
    proxyServer.listen(options.proxyPort ?? 0, proxyHost, () => {
      proxyServer.removeListener('error', reject);
      resolve();
    });
  });
  const controlAddr = controlServer.address();
  const proxyAddr = proxyServer.address();
  const controlPort = typeof controlAddr === 'object' && controlAddr ? controlAddr.port : options.port;
  const proxyPort = typeof proxyAddr === 'object' && proxyAddr ? proxyAddr.port : 0;

  const handle: TunnelServiceHandle = {
    port: controlPort,
    proxyPort,
    tunnelUrl: `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${controlPort}`,
    proxyBaseUrl: (hostId) => `http://${proxyHost}:${proxyPort}/t/${hostId}`,
    revokeHost(hostId) {
      const state = states.get(hostId);
      if (!state) return;
      state.connected = false;
      state.queued.length = 0;
      for (const waiter of state.nextWaiters.splice(0)) waiter.deliver(null);
      for (const pending of state.pending.values()) {
        clearTimeout(pending.timer);
        if (!pending.res.headersSent) {
          writeJson(pending.res, 503, { error: 'Host Agent tunnel revoked' });
        } else if (!pending.res.writableEnded) {
          pending.res.destroy();
        }
      }
      state.pending.clear();
    },
    async close() {
      for (const state of states.values()) {
        for (const waiter of state.nextWaiters.splice(0)) waiter.deliver(null);
        for (const pending of state.pending.values()) {
          clearTimeout(pending.timer);
          if (!pending.res.writableEnded) pending.res.destroy();
        }
        state.pending.clear();
      }
      const closingControl = new Promise<void>((resolve) => controlServer.close(() => resolve()));
      const closingProxy = new Promise<void>((resolve) => proxyServer.close(() => resolve()));
      controlServer.closeAllConnections?.();
      proxyServer.closeAllConnections?.();
      await Promise.all([closingControl, closingProxy]);
      if (activeService === handle) activeService = null;
    },
  };
  activeService = handle;
  logger.info(`[host-agent-tunnel] control port ${controlPort}, proxy port ${proxyPort}`);
  return handle;
}
