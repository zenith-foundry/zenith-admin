import http, { type ClientRequest, type IncomingMessage, type OutgoingHttpHeaders, type RequestOptions } from 'node:http';
import https from 'node:https';
import { config } from '../config';
import type {
  HostAgentExecRequest,
  HostAgentExecResult,
  HostAgentExecStreamEvent,
  HostAgentHealth,
  HostAgentPtyEvent,
  HostAgentPtyOpenRequest,
  HostAgentPtyOpenResult,
} from '@zenith/shared/host-agent';

export class HostAgentHttpError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = 'HostAgentHttpError';
  }
}

export function isHostAgentEnabled(): boolean {
  return config.hostAgent.mode === 'agent';
}

export function isHostOperationsDisabled(): boolean {
  return config.hostAgent.mode === 'disabled';
}

function requireHostAgentOptions(): { baseUrl?: string; socketPath?: string; token: string } {
  const { baseUrl, socketPath, token } = config.hostAgent;
  if (!baseUrl && !socketPath) throw new Error('Host Agent is not configured (HOST_AGENT_URL / HOST_AGENT_SOCKET missing)');
  if (!token) throw new Error('Host Agent token is not configured (HOST_AGENT_TOKEN missing)');
  return { baseUrl, socketPath, token };
}

function createAgentRequest(
  method: string,
  path: string,
  extraHeaders: OutgoingHttpHeaders = {},
): { request: ClientRequest; module: typeof http | typeof https; options: RequestOptions } {
  const { baseUrl, socketPath, token } = requireHostAgentOptions();
  const headers: OutgoingHttpHeaders = {
    authorization: `Bearer ${token}`,
    ...extraHeaders,
  };
  if (socketPath) {
    const options: RequestOptions = { socketPath, path, method, headers };
    return { request: http.request(options), module: http, options };
  }
  const url = new URL(path, baseUrl);
  const isHttps = url.protocol === 'https:';
  if (!isHttps && url.protocol !== 'http:') {
    throw new Error(`Unsupported Host Agent URL protocol: ${url.protocol}`);
  }
  const options: RequestOptions = {
    protocol: url.protocol,
    hostname: url.hostname,
    port: url.port ? Number(url.port) : isHttps ? 443 : 80,
    path: `${url.pathname}${url.search}`,
    method,
    headers,
  };
  const mod = isHttps ? https : http;
  return { request: mod.request(options), module: mod, options };
}

async function readResponseText(res: IncomingMessage, limit = 1024 * 1024): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of res) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    total += buf.length;
    if (total > limit) break;
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function parseErrorMessage(body: string, status: number): string {
  try {
    const parsed = JSON.parse(body) as { error?: unknown };
    if (typeof parsed.error === 'string' && parsed.error) return parsed.error;
  } catch {
    /* 非 JSON 错误体 */
  }
  return `Host Agent request failed with HTTP ${status}`;
}

export async function hostAgentRequestJson<T>(
  method: string,
  path: string,
  body?: unknown,
  timeoutMs = config.hostAgent.requestTimeoutMs,
): Promise<T> {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  const extraHeaders: OutgoingHttpHeaders = {};
  if (payload !== undefined) {
    extraHeaders['content-type'] = 'application/json';
    extraHeaders['content-length'] = Buffer.byteLength(payload);
  }
  return new Promise<T>((resolve, reject) => {
    let req: ClientRequest;
    try {
      ({ request: req } = createAgentRequest(method, path, extraHeaders));
    } catch (error) {
      reject(error);
      return;
    }
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      fn();
    };
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`Host Agent request timed out after ${timeoutMs}ms (${method} ${path})`));
    });
    req.on('error', (error) => finish(() => reject(error)));
    req.on('response', (res) => {
      void readResponseText(res)
        .then((text) => {
          const status = res.statusCode ?? 0;
          if (status < 200 || status >= 300) {
            finish(() => reject(new HostAgentHttpError(parseErrorMessage(text, status), status)));
            return;
          }
          try {
            finish(() => resolve(JSON.parse(text || '{}') as T));
          } catch (error) {
            finish(() => reject(error));
          }
        })
        .catch((error) => finish(() => reject(error)));
    });
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

export async function getHostAgentHealth(): Promise<HostAgentHealth> {
  return hostAgentRequestJson<HostAgentHealth>('GET', '/v1/health');
}

export async function hostAgentExec(request: HostAgentExecRequest): Promise<HostAgentExecResult> {
  return hostAgentRequestJson<HostAgentExecResult>('POST', '/v1/exec', request, (request.timeoutMs ?? config.hostAgent.requestTimeoutMs) + 5_000);
}

export interface HostAgentExecStreamHandlers {
  onData: (data: string) => void;
  onExit?: (code: number | null) => void;
}

export interface HostAgentExecStreamHandle {
  kill: () => void;
}

export function streamHostAgentExec(
  request: HostAgentExecRequest,
  handlers: HostAgentExecStreamHandlers,
): HostAgentExecStreamHandle {
  let aborted = false;
  let exitNotified = false;
  const notifyExit = (code: number | null) => {
    if (exitNotified) return;
    exitNotified = true;
    handlers.onExit?.(code);
  };
  let req: ClientRequest | null = null;
  try {
    const payload = JSON.stringify(request);
    ({ request: req } = createAgentRequest('POST', '/v1/exec-stream', {
      'content-type': 'application/json',
      'content-length': Buffer.byteLength(payload),
    }));
    req.write(payload);
  } catch (error) {
    handlers.onData(`[host-agent] ${error instanceof Error ? error.message : String(error)}\n`);
    notifyExit(null);
    return { kill: () => undefined };
  }
  const activeReq = req;
  const handleExitLine = (event: HostAgentExecStreamEvent) => {
    if (event.type === 'exit') notifyExit(event.code);
  };
  activeReq.on('response', (res) => {
    const status = res.statusCode ?? 0;
    if (status < 200 || status >= 300) {
      void readResponseText(res).then((text) => {
        if (aborted) return;
        handlers.onData(`[host-agent] ${parseErrorMessage(text, status)}\n`);
        notifyExit(null);
      });
      return;
    }
    let buffer = '';
    res.setEncoding('utf8');
    res.on('data', (chunk: string) => {
      buffer += chunk;
      let newline = buffer.indexOf('\n');
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line) {
          try {
            const event = JSON.parse(line) as HostAgentExecStreamEvent;
            if (event.type === 'stdout' || event.type === 'stderr') {
              if (!aborted) handlers.onData(event.data);
            } else {
              handleExitLine(event);
            }
          } catch {
            /* 忽略非法行 */
          }
        }
        newline = buffer.indexOf('\n');
      }
    });
    res.on('end', () => {
      if (!aborted) notifyExit(null);
    });
    res.on('close', () => {
      if (!aborted) notifyExit(null);
    });
  });
  activeReq.on('error', (error) => {
    if (aborted) return;
    handlers.onData(`[host-agent] ${error.message}\n`);
    notifyExit(null);
  });
  activeReq.end();
  return {
    kill: () => {
      if (aborted) return;
      aborted = true;
      activeReq.destroy();
    },
  };
}

export async function openHostAgentPty(request: HostAgentPtyOpenRequest): Promise<HostAgentPtyOpenResult> {
  return hostAgentRequestJson<HostAgentPtyOpenResult>('POST', '/v1/pty/open', request);
}

export interface HostAgentPtyStreamHandlers {
  onEvent: (event: HostAgentPtyEvent) => void;
  onError?: (error: Error) => void;
  onClose?: () => void;
}

export interface HostAgentPtyStreamHandle {
  abort: () => void;
}

export function subscribeHostAgentPty(
  sessionKey: string,
  afterSeq: number,
  handlers: HostAgentPtyStreamHandlers,
): Promise<HostAgentPtyStreamHandle> {
  return new Promise((resolve, reject) => {
    let req: ClientRequest;
    try {
      ({ request: req } = createAgentRequest('GET', `/v1/pty/${encodeURIComponent(sessionKey)}/stream?afterSeq=${afterSeq}`));
    } catch (error) {
      reject(error);
      return;
    }
    let resolved = false;
    let aborted = false;
    let closed = false;
    const notifyClose = () => {
      if (closed) return;
      closed = true;
      handlers.onClose?.();
    };
    req.on('response', (res) => {
      const status = res.statusCode ?? 0;
      if (status < 200 || status >= 300) {
        void readResponseText(res).then((text) => {
          reject(new HostAgentHttpError(parseErrorMessage(text, status), status));
        });
        return;
      }
      resolved = true;
      resolve({
        abort: () => {
          if (aborted) return;
          aborted = true;
          req.destroy();
          res.destroy();
        },
      });
      let buffer = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        buffer += chunk;
        let newline = buffer.indexOf('\n');
        while (newline >= 0) {
          const line = buffer.slice(0, newline).trim();
          buffer = buffer.slice(newline + 1);
          if (line) {
            try {
              handlers.onEvent(JSON.parse(line) as HostAgentPtyEvent);
            } catch {
              /* 忽略非法行 */
            }
          }
          newline = buffer.indexOf('\n');
        }
      });
      res.on('end', notifyClose);
      res.on('close', notifyClose);
      res.on('error', (error) => {
        if (!aborted) handlers.onError?.(error);
      });
    });
    req.on('error', (error) => {
      if (!resolved) {
        reject(error);
        return;
      }
      if (!aborted) handlers.onError?.(error);
    });
    req.end();
  });
}

export async function writeHostAgentPty(sessionKey: string, data: string): Promise<void> {
  await hostAgentRequestJson('POST', `/v1/pty/${encodeURIComponent(sessionKey)}/input`, { data });
}

export async function resizeHostAgentPty(sessionKey: string, cols: number, rows: number): Promise<void> {
  await hostAgentRequestJson('POST', `/v1/pty/${encodeURIComponent(sessionKey)}/resize`, { cols, rows });
}

export async function killHostAgentPty(sessionKey: string): Promise<void> {
  await hostAgentRequestJson('POST', `/v1/pty/${encodeURIComponent(sessionKey)}/kill`, {});
}
