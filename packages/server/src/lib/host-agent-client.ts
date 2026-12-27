import http, {
  type ClientRequest,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  type RequestOptions,
} from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import { PassThrough, Writable, type Readable } from 'node:stream';
import { createHmac, randomUUID } from 'node:crypto';
import { config } from '../config';
import { HOST_AGENT_PROTOCOL_VERSION, hostAgentSignaturePayload } from '@zenith/shared/host-agent';
import {
  HOST_AGENT_NONCE_HEADER,
  HOST_AGENT_PROTOCOL_HEADER,
  HOST_AGENT_SIGNATURE_HEADER,
  HOST_AGENT_TIMESTAMP_HEADER,
} from '@zenith/shared/host-agent';
import type {
  HostAgentDockerRequest,
  HostAgentExecRequest,
  HostAgentExecResult,
  HostAgentExecStreamEvent,
  HostAgentFsRequest,
  HostAgentHealth,
  HostAgentNetRequest,
  HostAgentNetResult,
  HostAgentPtyEvent,
  HostAgentPtyOpenRequest,
  HostAgentPtyOpenResult,
} from '@zenith/shared/host-agent';

export class HostAgentHttpError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
  ) {
    super(message);
    this.name = 'HostAgentHttpError';
  }
}

export function isHostAgentEnabled(): boolean {
  return config.hostAgent?.mode === 'agent';
}

export function isHostOperationsDisabled(): boolean {
  return config.hostAgent?.mode === 'disabled';
}

export interface HostAgentConnection {
  baseUrl?: string;
  socketPath?: string;
  token: string;
  requestTimeoutMs?: number;
}

function hostAgentConfig(): Required<Pick<HostAgentConnection, 'token' | 'requestTimeoutMs'>> &
  Pick<HostAgentConnection, 'baseUrl' | 'socketPath'> {
  const hostAgent = config.hostAgent;
  return {
    baseUrl: hostAgent?.baseUrl,
    socketPath: hostAgent?.socketPath,
    token: hostAgent?.token ?? '',
    requestTimeoutMs: hostAgent?.requestTimeoutMs ?? 30_000,
  };
}

const tlsFileCache = new Map<string, Buffer>();
function readTlsFile(filePath: string | undefined): Buffer | undefined {
  if (!filePath) return undefined;
  const cached = tlsFileCache.get(filePath);
  if (cached) return cached;
  const content = fs.readFileSync(filePath);
  tlsFileCache.set(filePath, content);
  return content;
}

function requireHostAgentOptions(connection?: HostAgentConnection): HostAgentConnection {
  const base = hostAgentConfig();
  const merged: HostAgentConnection = connection
    ? { ...base, ...connection, requestTimeoutMs: connection.requestTimeoutMs ?? base.requestTimeoutMs }
    : base;
  if (!merged.baseUrl && !merged.socketPath) {
    throw new Error('Host Agent is not configured (HOST_AGENT_URL / HOST_AGENT_SOCKET missing)');
  }
  if (!merged.token) throw new Error('Host Agent token is not configured (HOST_AGENT_TOKEN missing)');
  return merged;
}

function createAgentRequest(
  method: string,
  path: string,
  extraHeaders: OutgoingHttpHeaders = {},
  connection?: HostAgentConnection,
): { request: ClientRequest; module: typeof http | typeof https; options: RequestOptions } {
  const { baseUrl, socketPath, token } = requireHostAgentOptions(connection);
  const headers: OutgoingHttpHeaders = {
    authorization: `Bearer ${token}`,
    ...extraHeaders,
  };
  const timestamp = String(Date.now());
  const nonce = randomUUID();
  headers[HOST_AGENT_TIMESTAMP_HEADER] = timestamp;
  headers[HOST_AGENT_NONCE_HEADER] = nonce;
  headers[HOST_AGENT_SIGNATURE_HEADER] = createHmac('sha256', token)
    .update(hostAgentSignaturePayload(method, path, timestamp, nonce))
    .digest('hex');
  if (socketPath) {
    const options: RequestOptions = { socketPath, path, method, headers };
    return { request: http.request(options), module: http, options };
  }
  const normalizedBase = (baseUrl ?? '').replace(/\/+$/, '');
  const url = new URL(`${normalizedBase}${path.startsWith('/') ? path : `/${path}`}`);
  const isHttps = url.protocol === 'https:';
  if (!isHttps && url.protocol !== 'http:') {
    throw new Error(`Unsupported Host Agent URL protocol: ${url.protocol}`);
  }
  const tls = config.hostAgent?.tls;
  const tlsOptions = isHttps
    ? {
        rejectUnauthorized: tls?.rejectUnauthorized ?? true,
        ...(readTlsFile(tls?.caPath) ? { ca: readTlsFile(tls?.caPath) } : {}),
        ...(readTlsFile(tls?.certPath) ? { cert: readTlsFile(tls?.certPath) } : {}),
        ...(readTlsFile(tls?.keyPath) ? { key: readTlsFile(tls?.keyPath) } : {}),
      }
    : {};
  const options: RequestOptions = {
    protocol: url.protocol,
    hostname: url.hostname,
    port: url.port ? Number(url.port) : isHttps ? 443 : 80,
    path: `${url.pathname}${url.search}`,
    method,
    headers,
    ...tlsOptions,
  };
  const mod = isHttps ? https : http;
  return { request: mod.request(options), module: mod, options };
}

function assertAgentProtocol(res: IncomingMessage): void {
  const protocol = res.headers[HOST_AGENT_PROTOCOL_HEADER];
  if (protocol !== String(HOST_AGENT_PROTOCOL_VERSION)) {
    throw new Error(
      `Host Agent protocol mismatch: expected ${HOST_AGENT_PROTOCOL_VERSION}, received ${String(protocol ?? 'none')}`,
    );
  }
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

function parseErrorPayload(body: string, status: number): { message: string; code?: string } {
  try {
    const parsed = JSON.parse(body) as { error?: unknown; code?: unknown };
    return {
      message:
        typeof parsed.error === 'string' && parsed.error
          ? parsed.error
          : `Host Agent request failed with HTTP ${status}`,
      ...(typeof parsed.code === 'string' && parsed.code ? { code: parsed.code } : {}),
    };
  } catch {
    return { message: `Host Agent request failed with HTTP ${status}` };
  }
}

function parseErrorMessage(body: string, status: number): string {
  return parseErrorPayload(body, status).message;
}

async function hostAgentRequestJson<T>(
  method: string,
  path: string,
  body?: unknown,
  timeoutMs = hostAgentConfig().requestTimeoutMs,
  connection?: HostAgentConnection,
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
      ({ request: req } = createAgentRequest(method, path, extraHeaders, connection));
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
          try {
            assertAgentProtocol(res);
          } catch (error) {
            finish(() => reject(error));
            return;
          }
          const status = res.statusCode ?? 0;
          if (status < 200 || status >= 300) {
            const payload = parseErrorPayload(text, status);
            finish(() => reject(new HostAgentHttpError(payload.message, status, payload.code)));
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

export async function getHostAgentHealth(connection?: HostAgentConnection): Promise<HostAgentHealth> {
  return hostAgentRequestJson<HostAgentHealth>('GET', '/v1/health', undefined, undefined, connection);
}

export async function hostAgentExec(
  request: HostAgentExecRequest,
  connection?: HostAgentConnection,
): Promise<HostAgentExecResult> {
  const timeout = (request.timeoutMs ?? connection?.requestTimeoutMs ?? hostAgentConfig().requestTimeoutMs) + 5_000;
  return hostAgentRequestJson<HostAgentExecResult>('POST', '/v1/exec', request, timeout, connection);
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
  connection?: HostAgentConnection,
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
    ({ request: req } = createAgentRequest(
      'POST',
      '/v1/exec-stream',
      {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(payload),
      },
      connection,
    ));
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
    try {
      assertAgentProtocol(res);
    } catch (error) {
      if (!aborted) {
        handlers.onData(`[host-agent] ${error instanceof Error ? error.message : String(error)}\n`);
        notifyExit(null);
      }
      res.resume();
      return;
    }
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

export async function openHostAgentPty(
  request: HostAgentPtyOpenRequest,
  connection?: HostAgentConnection,
): Promise<HostAgentPtyOpenResult> {
  return hostAgentRequestJson<HostAgentPtyOpenResult>('POST', '/v1/pty/open', request, undefined, connection);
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
  connection?: HostAgentConnection,
): Promise<HostAgentPtyStreamHandle> {
  return new Promise((resolve, reject) => {
    let req: ClientRequest;
    try {
      ({ request: req } = createAgentRequest(
        'GET',
        `/v1/pty/${encodeURIComponent(sessionKey)}/stream?afterSeq=${afterSeq}`,
        {},
        connection,
      ));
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
      try {
        assertAgentProtocol(res);
      } catch (error) {
        reject(error);
        res.resume();
        return;
      }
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

export async function writeHostAgentPty(
  sessionKey: string,
  data: string,
  connection?: HostAgentConnection,
): Promise<void> {
  await hostAgentRequestJson(
    'POST',
    `/v1/pty/${encodeURIComponent(sessionKey)}/input`,
    { data },
    undefined,
    connection,
  );
}

export async function resizeHostAgentPty(
  sessionKey: string,
  cols: number,
  rows: number,
  connection?: HostAgentConnection,
): Promise<void> {
  await hostAgentRequestJson(
    'POST',
    `/v1/pty/${encodeURIComponent(sessionKey)}/resize`,
    { cols, rows },
    undefined,
    connection,
  );
}

export async function killHostAgentPty(sessionKey: string, connection?: HostAgentConnection): Promise<void> {
  await hostAgentRequestJson('POST', `/v1/pty/${encodeURIComponent(sessionKey)}/kill`, {}, undefined, connection);
}

export async function hostAgentNetCall<T = HostAgentNetResult>(
  request: HostAgentNetRequest,
  connection?: HostAgentConnection,
): Promise<T> {
  return hostAgentRequestJson<T>('POST', '/v1/net/op', request, undefined, connection);
}

export async function hostAgentDockerCall<T>(
  action: string,
  payload: Record<string, unknown> = {},
  connection?: HostAgentConnection,
): Promise<T> {
  const body: HostAgentDockerRequest = { action, payload };
  const timeout = Math.max(connection?.requestTimeoutMs ?? hostAgentConfig().requestTimeoutMs, 120_000);
  return hostAgentRequestJson<T>('POST', '/v1/docker', body, timeout, connection);
}

export async function hostAgentFsCall<T>(request: HostAgentFsRequest, connection?: HostAgentConnection): Promise<T> {
  return hostAgentRequestJson<T>('POST', '/v1/fs/op', request, undefined, connection);
}

/** 创建经 Host Agent 读取文件内容的可读流（支持 start/end 字节区间） */
export function createHostAgentReadStream(
  filePath: string,
  options: { start?: number; end?: number } = {},
  connection?: HostAgentConnection,
): Readable {
  const pass = new PassThrough();
  const query = new URLSearchParams({ path: filePath });
  if (options.start !== undefined) query.set('start', String(options.start));
  if (options.end !== undefined) query.set('end', String(options.end));
  let req: ClientRequest;
  try {
    ({ request: req } = createAgentRequest('GET', `/v1/fs/download?${query.toString()}`, {}, connection));
  } catch (error) {
    pass.destroy(error instanceof Error ? error : new Error(String(error)));
    return pass;
  }
  req.on('response', (res) => {
    try {
      assertAgentProtocol(res);
    } catch (error) {
      res.resume();
      pass.destroy(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    const status = res.statusCode ?? 0;
    if (status < 200 || status >= 300) {
      void readResponseText(res).then((text) => {
        const payload = parseErrorPayload(text, status);
        pass.destroy(new HostAgentHttpError(payload.message, status, payload.code));
      });
      return;
    }
    res.on('error', (error) => pass.destroy(error));
    res.on('aborted', () => pass.destroy(new Error('Host Agent file stream aborted')));
    res.pipe(pass);
  });
  req.on('error', (error) => pass.destroy(error));
  req.end();
  return pass;
}

/** 创建经 Host Agent 写入文件的可写流；finish 仅在 Agent 确认写完后触发 */
export function createHostAgentWriteStream(
  filePath: string,
  options: { flags?: string; mode?: number } = {},
  connection?: HostAgentConnection,
): Writable {
  const query = new URLSearchParams({ path: filePath });
  if (options.flags) query.set('flag', options.flags);
  if (options.mode !== undefined) query.set('mode', String(options.mode));
  let req: ClientRequest | null = null;
  let responsePromise: Promise<void> | null = null;
  const start = () => {
    if (req) return;
    ({ request: req } = createAgentRequest('PUT', `/v1/fs/upload?${query.toString()}`, {}, connection));
    const activeReq = req;
    responsePromise = new Promise<void>((resolve, reject) => {
      activeReq.on('response', (res) => {
        try {
          assertAgentProtocol(res);
        } catch (error) {
          res.resume();
          reject(error);
          return;
        }
        void readResponseText(res).then((text) => {
          const status = res.statusCode ?? 0;
          if (status >= 200 && status < 300) {
            resolve();
            return;
          }
          const payload = parseErrorPayload(text, status);
          reject(new HostAgentHttpError(payload.message, status, payload.code));
        });
      });
      activeReq.on('error', (error) => reject(error));
    });
    responsePromise.catch(() => undefined);
  };
  return new Writable({
    write(chunk: Buffer | string, encoding: BufferEncoding, callback: (error?: Error | null) => void) {
      try {
        start();
      } catch (error) {
        callback(error instanceof Error ? error : new Error(String(error)));
        return;
      }
      const active = req!;
      const ok = Buffer.isBuffer(chunk) ? active.write(chunk) : active.write(Buffer.from(chunk, encoding));
      if (ok) {
        callback();
      } else {
        active.once('drain', () => callback());
      }
    },
    final(callback: (error?: Error | null) => void) {
      try {
        start();
      } catch (error) {
        callback(error instanceof Error ? error : new Error(String(error)));
        return;
      }
      req!.end();
      void responsePromise!.then(
        () => callback(),
        (error) => callback(error instanceof Error ? error : new Error(String(error))),
      );
    },
    destroy(error: Error | null, callback: (error?: Error | null) => void) {
      if (req && !req.destroyed) req.destroy();
      callback(error);
    },
  });
}
