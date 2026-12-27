import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../config';
import { localExecutor } from './host-exec';
import { createHostAgentTerminalProcess } from './host-agent-terminal';

const originalHostAgent = { ...config.hostAgent };

interface MockRequest {
  method: string;
  url: string;
  authorization: string | undefined;
  body: unknown;
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  if (chunks.length === 0) return undefined;
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}

describe('Host Agent client integration', () => {
  let server: http.Server;
  let baseUrl: string;
  const requests: MockRequest[] = [];
  let execResponse:
    | { status: number; body: unknown }
    | ((body: unknown) => { status: number; body: unknown }) = {
    status: 200,
    body: { stdout: 'agent-ok\n', stderr: '', code: 0 },
  };

  beforeAll(async () => {
    server = http.createServer((req: IncomingMessage, res: ServerResponse) => {
      res.setHeader('x-zenith-agent-protocol', '1');
      void (async () => {
        const body = await readJsonBody(req);
        requests.push({
          method: req.method ?? 'GET',
          url: req.url ?? '/',
          authorization: req.headers.authorization,
          body,
        });
        const url = req.url ?? '/';
        if (req.method === 'POST' && url === '/v1/exec') {
          const response = typeof execResponse === 'function' ? execResponse(body) : execResponse;
          res.writeHead(response.status, { 'content-type': 'application/json' });
          res.end(JSON.stringify(response.body));
          return;
        }
        if (req.method === 'POST' && url === '/v1/exec-stream') {
          res.writeHead(200, { 'content-type': 'application/x-ndjson' });
          res.write(`${JSON.stringify({ type: 'stdout', data: 'line-1\n' })}\n`);
          res.write(`${JSON.stringify({ type: 'stderr', data: 'err-1\n' })}\n`);
          res.write(`${JSON.stringify({ type: 'exit', code: 0, signal: null })}\n`);
          res.end();
          return;
        }
        if (req.method === 'POST' && url === '/v1/pty/open') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ sessionKey: 'server-test-session', pid: 4242 }));
          return;
        }
        if (req.method === 'GET' && url.startsWith('/v1/pty/server-test-session/stream')) {
          res.writeHead(200, { 'content-type': 'application/x-ndjson' });
          res.write(`${JSON.stringify({ type: 'data', seq: 1, data: 'pty-hello' })}\n`);
          res.write(`${JSON.stringify({ type: 'exit', seq: 2, exitCode: 0 })}\n`);
          res.end();
          return;
        }
        if (req.method === 'POST' && /^\/v1\/pty\/server-test-session\/(input|resize|kill)$/.test(url)) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
          return;
        }
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'not found' }));
      })().catch((error) => {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: String(error) }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  afterEach(() => {
    Object.assign(config.hostAgent, originalHostAgent);
    requests.length = 0;
    execResponse = { status: 200, body: { stdout: 'agent-ok\n', stderr: '', code: 0 } };
  });

  function useAgent(): void {
    Object.assign(config.hostAgent, {
      mode: 'agent',
      baseUrl,
      socketPath: undefined,
      token: 'server-test-token',
      requestTimeoutMs: 5_000,
    });
  }

  it('routes localExecutor.exec through the Host Agent and preserves options', async () => {
    useAgent();
    const result = await localExecutor.exec('echo', ['hello'], { timeoutMs: 1234, maxBuffer: 2048 });
    expect(result).toEqual({ stdout: 'agent-ok\n', stderr: '' });
    const call = requests.find((request) => request.url === '/v1/exec');
    expect(call?.authorization).toBe('Bearer server-test-token');
    expect(call?.body).toMatchObject({
      file: 'echo',
      args: ['hello'],
      timeoutMs: 1234,
      maxBuffer: 2048,
    });
  });

  it('maps non-zero exit codes and agent errors to HostExecError', async () => {
    useAgent();
    execResponse = { status: 200, body: { stdout: 'out', stderr: 'bad', code: 2 } };
    await expect(localExecutor.exec('false', [])).rejects.toMatchObject({ code: 2, stdout: 'out', stderr: 'bad' });

    execResponse = { status: 200, body: { stdout: '', stderr: '', code: null, error: 'timed out' } };
    await expect(localExecutor.exec('sleep', ['10'])).rejects.toMatchObject({ code: null, message: 'timed out' });
  });

  it('streams command output and exit through the Host Agent', async () => {
    useAgent();
    const chunks: string[] = [];
    let exitCode: number | null | undefined;
    const handle = await localExecutor.execStream('tail', ['-f', 'a.log'], {
      onData: (data) => chunks.push(data),
      onExit: (code) => {
        exitCode = code;
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(chunks.join('')).toContain('line-1');
    expect(chunks.join('')).toContain('err-1');
    expect(exitCode).toBe(0);
    handle.kill();
  });

  it('proxies terminal lifecycle to the Host Agent', async () => {
    useAgent();
    const outputs: string[] = [];
    let exits = 0;
    const terminal = await createHostAgentTerminalProcess({
      sessionKey: 'server-test-session',
      file: 'powershell.exe',
      args: [],
      cols: 100,
      rows: 30,
      onData: (data) => outputs.push(data),
      onExit: () => {
        exits += 1;
      },
    });
    terminal.write('dir\r');
    terminal.resize(120, 40);
    terminal.kill();
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(outputs.join('')).toContain('pty-hello');
    expect(exits).toBe(1);
    const urls = requests.map((request) => `${request.method} ${request.url}`);
    expect(urls).toContain('POST /v1/pty/open');
    expect(urls).toContain('GET /v1/pty/server-test-session/stream?afterSeq=0');
    expect(urls).toContain('POST /v1/pty/server-test-session/input');
    expect(urls).toContain('POST /v1/pty/server-test-session/resize');
    expect(urls).toContain('POST /v1/pty/server-test-session/kill');
  });
});
