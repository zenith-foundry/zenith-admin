import http from 'node:http';
import https from 'node:https';
import { Readable } from 'node:stream';
import type { AddressInfo } from 'node:net';
import type { HostAgentConfig } from './config';
import type { HostAgentServerHandle } from './server';

interface TunnelEnvelope {
  id: string;
  method: string;
  path: string;
  headers: Record<string, string>;
  bodyBase64: string;
}

function requestTunnel(url: URL, method: string, headers: Record<string, string>): Promise<http.IncomingMessage> {
  return new Promise((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http;
    const req = client.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port,
        path: `${url.pathname}${url.search}`,
        method,
        headers,
      },
      (res) => resolve(res),
    );
    req.on('error', reject);
    req.end();
  });
}

async function readJson(res: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of res) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? (JSON.parse(text) as unknown) : undefined;
}

/**
 * Outbound 隧道客户端：Agent 主动长轮询 Server 的 tunnel 控制面，把控制面收到的
 * HTTP 请求转发给本地 127.0.0.1 的 Agent 服务，并将响应（含流式输出）回传 Server。
 * 远程 Agent 无需开放任何入站端口。
 */
export function startHostAgentTunnelClient(
  config: HostAgentConfig,
  server: HostAgentServerHandle,
): { stop: () => void } {
  if (!config.tunnelUrl || !config.tunnelHostId) throw new Error('Missing tunnel config');
  const tunnelBase = config.tunnelUrl.replace(/\/+$/, '');
  const hostId = config.tunnelHostId;
  const localAddress = server.server.address() as AddressInfo | null;
  if (!localAddress) throw new Error('Local Host Agent server is not listening');
  const localPort = localAddress.port;
  let stopped = false;

  const postResult = (
    requestId: string,
    status: number,
    headers: http.IncomingHttpHeaders,
    source: http.IncomingMessage,
  ): Promise<void> => {
    const url = new URL(`${tunnelBase}/tunnel/${hostId}/result/${requestId}`);
    const serializedHeaders: Record<string, string | string[]> = {};
    for (const [key, value] of Object.entries(headers)) {
      if (value === undefined) continue;
      const lower = key.toLowerCase();
      if (lower === 'connection' || lower === 'transfer-encoding' || lower === 'content-length') continue;
      serializedHeaders[key] = value;
    }
    return new Promise<void>((resolve, reject) => {
      const client = url.protocol === 'https:' ? https : http;
      const req = client.request(
        {
          protocol: url.protocol,
          hostname: url.hostname,
          port: url.port,
          path: `${url.pathname}${url.search}`,
          method: 'POST',
          headers: {
            authorization: `Bearer ${config.token}`,
            'x-tunnel-status': String(status),
            'x-tunnel-headers': encodeURIComponent(JSON.stringify(serializedHeaders)),
            'content-type': 'application/octet-stream',
          },
        },
        (res) => {
          res.resume();
          res.on('end', () => resolve());
        },
      );
      req.on('error', reject);
      source.on('error', (error) => {
        req.destroy(error);
        reject(error);
      });
      // 流式源可能暂时没有响应体（如等待输入的 PTY）：先刷出请求头，让上游立即建立结果流
      req.flushHeaders();
      source.pipe(req);
    });
  };

  const executeEnvelope = async (envelope: TunnelEnvelope): Promise<void> => {
    const body = envelope.bodyBase64 ? Buffer.from(envelope.bodyBase64, 'base64') : undefined;
    await new Promise<void>((resolve) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port: localPort,
          method: envelope.method,
          path: envelope.path,
          headers: {
            ...envelope.headers,
            ...(body ? { 'content-length': String(body.length) } : {}),
          },
        },
        (res) => {
          void postResult(envelope.id, res.statusCode ?? 502, res.headers, res)
            .catch(() => undefined)
            .finally(resolve);
        },
      );
      req.on('error', (error) => {
        const payload = Buffer.from(JSON.stringify({ error: error.message, code: 'TUNNEL_LOCAL_ERROR' }));
        void new Promise<void>((done) => {
          const reader = Readable.from([payload]);
          postResult(
            envelope.id,
            502,
            { 'content-type': 'application/json' },
            reader as unknown as http.IncomingMessage,
          )
            .catch(() => undefined)
            .finally(done);
        }).finally(resolve);
      });
      if (body) req.write(body);
      req.end();
    });
  };

  const pollLoop = async (): Promise<void> => {
    while (!stopped) {
      try {
        const url = new URL(`${tunnelBase}/tunnel/${hostId}/next`);
        const res = await requestTunnel(url, 'GET', {
          authorization: `Bearer ${config.token}`,
          accept: 'application/json',
        });
        if (res.statusCode === 200) {
          const envelope = (await readJson(res)) as TunnelEnvelope | undefined;
          if (envelope) void executeEnvelope(envelope);
          continue;
        }
        res.resume();
        if (res.statusCode === 204) continue;
        if (res.statusCode === 401 || res.statusCode === 403) {
          console.error(`[host-agent] tunnel auth rejected (${res.statusCode})`);
          await new Promise((resolve) => setTimeout(resolve, 5000));
          continue;
        }
        await new Promise((resolve) => setTimeout(resolve, 2000));
      } catch {
        if (stopped) break;
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    }
  };

  void pollLoop();
  return {
    stop() {
      stopped = true;
    },
  };
}
