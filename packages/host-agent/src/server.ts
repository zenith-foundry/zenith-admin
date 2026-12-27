import fs from 'node:fs';
import { createHmac, timingSafeEqual } from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import https from 'node:https';
import os from 'node:os';
import type { AddressInfo } from 'node:net';
import {
  HOST_AGENT_CAPABILITIES,
  HOST_AGENT_NONCE_HEADER,
  HOST_AGENT_PROTOCOL_HEADER,
  HOST_AGENT_PROTOCOL_VERSION,
  HOST_AGENT_SIGNATURE_HEADER,
  HOST_AGENT_TIMESTAMP_HEADER,
  hostAgentDockerRequestSchema,
  hostAgentExecRequestSchema,
  hostAgentFsRequestSchema,
  hostAgentNetRequestSchema,
  hostAgentPtyInputSchema,
  hostAgentPtyOpenRequestSchema,
  hostAgentPtyResizeSchema,
  hostAgentSignaturePayload,
} from '@zenith/shared/host-agent';
import type { HostAgentConfig } from './config';
import { isAllowedBinary } from './config';
import { handleDockerAction } from './docker';
import { executeCommand } from './exec';
import { handleFsOp, streamFsDownload, streamFsUpload } from './fs';
import { handleNetOp } from './net';
import { HostAgentRequestError, PtySessionManager } from './pty-sessions';
import { getHostAgentSystemInfo } from './system-info';

const MAX_BODY_BYTES = 1024 * 1024;

function writeJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('content-length', Buffer.byteLength(body));
  res.end(body);
}

function readJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new HostAgentRequestError('Request body too large', 413));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HostAgentRequestError('Invalid JSON body', 400));
      }
    });
    req.on('error', (error) => reject(error));
  });
}

function requireAuth(
  req: IncomingMessage,
  token: string,
  skewMs: number,
  nonces: Map<string, number>,
): { ok: true } | { ok: false; message: string } {
  if (req.headers.authorization !== `Bearer ${token}`) return { ok: false, message: 'Unauthorized' };
  const timestamp = req.headers[HOST_AGENT_TIMESTAMP_HEADER];
  const nonce = req.headers[HOST_AGENT_NONCE_HEADER];
  const signature = req.headers[HOST_AGENT_SIGNATURE_HEADER];
  if (typeof timestamp !== 'string' || typeof nonce !== 'string' || typeof signature !== 'string') {
    return { ok: false, message: 'Missing Host Agent request signature headers' };
  }
  const ts = Number(timestamp);
  const now = Date.now();
  if (!Number.isFinite(ts) || Math.abs(now - ts) > skewMs) {
    return { ok: false, message: 'Host Agent request timestamp outside allowed window' };
  }
  const expected = createHmac('sha256', token)
    .update(hostAgentSignaturePayload(req.method ?? 'GET', req.url ?? '/', timestamp, nonce))
    .digest('hex');
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(signature, 'utf8');
  if (expectedBuf.length !== providedBuf.length || !timingSafeEqual(expectedBuf, providedBuf)) {
    return { ok: false, message: 'Invalid Host Agent request signature' };
  }
  const existing = nonces.get(nonce);
  if (existing !== undefined && existing > now) {
    return { ok: false, message: 'Host Agent request nonce replay detected' };
  }
  for (const [key, expiresAt] of nonces) {
    if (expiresAt <= now) nonces.delete(key);
  }
  nonces.set(nonce, now + skewMs * 2);
  return { ok: true };
}

export interface HostAgentServerHandle {
  server: http.Server | https.Server;
  ptyManager: PtySessionManager;
  listen(): Promise<void>;
  close(): Promise<void>;
}

export function createHostAgentServer(config: HostAgentConfig): HostAgentServerHandle {
  const startedAt = new Date().toISOString();
  const nonces = new Map<string, number>();
  let activeExec = 0;
  let auditQueue: Promise<void> = Promise.resolve();
  const appendAudit = (entry: Record<string, unknown>) => {
    if (!config.auditLogPath) return;
    const line = `${JSON.stringify({ ts: new Date().toISOString(), ...entry })}\n`;
    auditQueue = auditQueue
      .then(() => fs.promises.appendFile(config.auditLogPath!, line, 'utf8'))
      .catch(() => undefined);
  };
  const ptyManager = new PtySessionManager({
    allowedShells: config.allowedShells,
    idleTtlMs: config.idleTtlMs,
    exitedRetentionMs: config.exitedRetentionMs,
    maxSessions: config.maxPtySessions,
    bufferBytes: config.ptyBufferBytes,
  });

  if (Boolean(config.tlsCertPath) !== Boolean(config.tlsKeyPath)) {
    throw new Error('HOST_AGENT_TLS_CERT and HOST_AGENT_TLS_KEY must be configured together');
  }
  const requestHandler = async (req: IncomingMessage, res: ServerResponse) => {
    const auditStartedAt = Date.now();
    res.setHeader(HOST_AGENT_PROTOCOL_HEADER, String(HOST_AGENT_PROTOCOL_VERSION));
    res.on('finish', () => {
      appendAudit({
        method: req.method,
        path: (req.url ?? '/').split('?')[0],
        status: res.statusCode,
        durationMs: Date.now() - auditStartedAt,
      });
    });
    try {
      const auth = requireAuth(req, config.token, config.requestSkewMs, nonces);
      if (!auth.ok) {
        appendAudit({
          method: req.method,
          path: (req.url ?? '/').split('?')[0],
          status: auth.message === 'Unauthorized' ? 401 : 403,
          reason: auth.message,
        });
        writeJson(res, auth.message === 'Unauthorized' ? 401 : 403, { error: auth.message });
        return;
      }
      const url = new URL(req.url ?? '/', 'http://host-agent.local');
      const pathname = url.pathname;
      const method = req.method ?? 'GET';

      if (method === 'GET' && pathname === '/v1/health') {
        const systemInfo = await getHostAgentSystemInfo();
        writeJson(res, 200, {
          ok: true,
          protocolVersion: HOST_AGENT_PROTOCOL_VERSION,
          version: config.version,
          hostname: os.hostname(),
          home: systemInfo.home,
          platform: systemInfo.platform,
          arch: process.arch,
          pid: process.pid,
          startedAt,
          capabilities: [...HOST_AGENT_CAPABILITIES],
          activePtySessions: ptyManager.activeCount,
          drives: systemInfo.drives,
          shells: systemInfo.shells,
          defaultShell: systemInfo.defaultShell,
        });
        return;
      }

      if (method === 'POST' && (pathname === '/v1/exec' || pathname === '/v1/exec-stream')) {
        if (activeExec >= config.maxConcurrentExec) {
          writeJson(res, 429, { error: 'Host Agent concurrent exec limit exceeded' });
          return;
        }
        activeExec += 1;
        try {
          const body = hostAgentExecRequestSchema.parse(await readJson(req));
          if (!isAllowedBinary(body.file, config.allowedBinaries)) {
            writeJson(res, 403, { error: `Binary not allowed: ${body.file}` });
            return;
          }
          if (pathname === '/v1/exec') {
            const controller = new AbortController();
            res.on('close', () => {
              if (!res.writableEnded) controller.abort();
            });
            const result = await executeCommand(body, {
              signal: controller.signal,
              defaultTimeoutMs: config.defaultExecTimeoutMs,
              defaultMaxBuffer: config.defaultExecMaxBuffer,
            });
            writeJson(res, 200, result);
            return;
          }
          res.statusCode = 200;
          res.setHeader('content-type', 'application/x-ndjson; charset=utf-8');
          res.setHeader('cache-control', 'no-store');
          res.setHeader('connection', 'keep-alive');
          res.flushHeaders?.();
          const controller = new AbortController();
          req.on('close', () => {
            if (!res.writableEnded) controller.abort();
          });
          await executeCommand(body, {
            signal: controller.signal,
            defaultTimeoutMs: config.defaultExecTimeoutMs,
            defaultMaxBuffer: config.defaultExecMaxBuffer,
            stream: {
              onEvent: (event) => {
                if (!res.destroyed && !res.writableEnded) res.write(`${JSON.stringify(event)}\n`);
              },
            },
          });
          if (!res.writableEnded) res.end();
          return;
        } finally {
          activeExec -= 1;
        }
      }

      if (method === 'POST' && pathname === '/v1/fs/op') {
        const body = hostAgentFsRequestSchema.parse(await readJson(req));
        const result = await handleFsOp(body, config);
        writeJson(res, 200, result);
        return;
      }

      if (method === 'GET' && pathname === '/v1/fs/download') {
        const target = url.searchParams.get('path');
        if (!target) {
          writeJson(res, 400, { error: 'Missing path' });
          return;
        }
        await streamFsDownload(
          target,
          url.searchParams.get('start') ?? undefined,
          url.searchParams.get('end') ?? undefined,
          res,
          config,
        );
        return;
      }

      if (method === 'PUT' && pathname === '/v1/fs/upload') {
        const target = url.searchParams.get('path');
        if (!target) {
          writeJson(res, 400, { error: 'Missing path' });
          return;
        }
        await streamFsUpload(
          req,
          target,
          {
            ...(url.searchParams.get('flag') ? { flag: url.searchParams.get('flag')! } : {}),
            ...(url.searchParams.get('mode') ? { mode: url.searchParams.get('mode')! } : {}),
          },
          res,
          config,
        );
        return;
      }

      if (method === 'POST' && pathname === '/v1/net/op') {
        const body = hostAgentNetRequestSchema.parse(await readJson(req));
        const result = await handleNetOp(body);
        writeJson(res, 200, result);
        return;
      }

      if (method === 'POST' && pathname === '/v1/docker') {
        const body = hostAgentDockerRequestSchema.parse(await readJson(req));
        const result = await handleDockerAction(body.action, body.payload ?? {}, config);
        writeJson(res, 200, result);
        return;
      }

      if (method === 'POST' && pathname === '/v1/pty/open') {
        const body = hostAgentPtyOpenRequestSchema.parse(await readJson(req));
        const result = await ptyManager.open(body);
        writeJson(res, 200, result);
        return;
      }

      const ptyMatch = /^\/v1\/pty\/([^/]+)\/(stream|input|resize|kill)$/.exec(pathname);
      if (ptyMatch) {
        const key = decodeURIComponent(ptyMatch[1]!);
        const action = ptyMatch[2];
        if (action === 'stream' && method === 'GET') {
          const afterSeq = Number(url.searchParams.get('afterSeq') ?? '0');
          ptyManager.subscribe(key, Number.isFinite(afterSeq) && afterSeq >= 0 ? afterSeq : 0, res);
          return;
        }
        if (action === 'input' && method === 'POST') {
          const body = hostAgentPtyInputSchema.parse(await readJson(req));
          ptyManager.write(key, body.data);
          writeJson(res, 200, { ok: true });
          return;
        }
        if (action === 'resize' && method === 'POST') {
          const body = hostAgentPtyResizeSchema.parse(await readJson(req));
          ptyManager.resize(key, body.cols, body.rows);
          writeJson(res, 200, { ok: true });
          return;
        }
        if (action === 'kill' && method === 'POST') {
          const found = ptyManager.kill(key);
          writeJson(res, 200, { ok: true, found });
          return;
        }
      }

      writeJson(res, 404, { error: 'Not found' });
    } catch (error) {
      if (res.headersSent) {
        if (!res.writableEnded) res.end();
        return;
      }
      if (error instanceof HostAgentRequestError) {
        writeJson(res, error.status, { error: error.message, ...(error.code ? { code: error.code } : {}) });
        return;
      }
      if (error instanceof Error && error.name === 'ZodError') {
        writeJson(res, 400, { error: `Invalid request: ${error.message}` });
        return;
      }
      const message = error instanceof Error ? error.message : String(error);
      writeJson(res, 500, { error: message });
    }
  };

  const tlsOptions = config.tlsCertPath
    ? {
        cert: fs.readFileSync(config.tlsCertPath),
        key: fs.readFileSync(config.tlsKeyPath!),
        ...(config.tlsCaPath ? { ca: fs.readFileSync(config.tlsCaPath) } : {}),
        ...(config.requireClientCert ? { requestCert: true, rejectUnauthorized: true } : {}),
      }
    : null;
  const server = tlsOptions ? https.createServer(tlsOptions, requestHandler) : http.createServer(requestHandler);

  // 长连接流式终端/日志允许长时间保持
  server.requestTimeout = 0;
  server.headersTimeout = 0;
  server.timeout = 0;

  return {
    server,
    ptyManager,
    listen() {
      return new Promise((resolve, reject) => {
        const onError = (error: Error) => {
          server.off('listening', onListening);
          reject(error);
        };
        const onListening = () => {
          server.off('error', onError);
          resolve();
        };
        server.once('error', onError);
        server.once('listening', onListening);
        if (config.socketPath) server.listen(config.socketPath);
        else server.listen(config.port, config.host);
      });
    },
    close() {
      return new Promise((resolve) => {
        ptyManager.dispose();
        server.close(() => resolve());
        // 关闭仍挂起的流式连接，避免 close 一直等待
        server.closeAllConnections?.();
      });
    },
  };
}

export function describeAddress(handle: HostAgentServerHandle, config: HostAgentConfig): string {
  if (config.socketPath) return `unix://${config.socketPath}`;
  const address = handle.server.address() as AddressInfo | null;
  const protocol = config.tlsCertPath ? 'https' : 'http';
  return address ? `${protocol}://${address.address}:${address.port}` : `${protocol}://${config.host}:${config.port}`;
}
