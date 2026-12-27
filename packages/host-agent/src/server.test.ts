import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHmac, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  HOST_AGENT_NONCE_HEADER,
  HOST_AGENT_SIGNATURE_HEADER,
  HOST_AGENT_TIMESTAMP_HEADER,
  hostAgentSignaturePayload,
} from '@zenith/shared/host-agent';
import type { HostAgentConfig } from './config';
import { createHostAgentServer, type HostAgentServerHandle } from './server';

const TOKEN = 'test-host-agent-token';

function createTestConfig(overrides: Partial<HostAgentConfig> = {}): HostAgentConfig {
  const shell = process.platform === 'win32' ? 'cmd.exe' : 'sh';
  return {
    host: '127.0.0.1',
    port: 0,
    token: TOKEN,
    allowedShells: [shell],
    allowedBinaries: ['*'],
    allowedFsRoots: ['*'],
    requireClientCert: false,
    requestSkewMs: 60_000,
    maxConcurrentExec: 16,
    idleTtlMs: 5_000,
    exitedRetentionMs: 5_000,
    maxPtySessions: 4,
    ptyBufferBytes: 64 * 1024,
    defaultExecTimeoutMs: 5_000,
    defaultExecMaxBuffer: 1024 * 1024,
    version: 'test',
    ...overrides,
  };
}

describe('host-agent HTTP server', () => {
  let handle: HostAgentServerHandle;
  let baseUrl: string;

  beforeAll(async () => {
    handle = createHostAgentServer(createTestConfig());
    await handle.listen();
    const address = handle.server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await handle.close();
  });

  function signatureHeaders(method: string, requestPath: string, timestamp = String(Date.now()), nonce = randomUUID()) {
    const signature = createHmac('sha256', TOKEN)
      .update(hostAgentSignaturePayload(method, requestPath, timestamp, nonce))
      .digest('hex');
    return {
      authorization: `Bearer ${TOKEN}`,
      [HOST_AGENT_TIMESTAMP_HEADER]: timestamp,
      [HOST_AGENT_NONCE_HEADER]: nonce,
      [HOST_AGENT_SIGNATURE_HEADER]: signature,
    };
  }

  function agentFetch(requestPath: string, init: RequestInit = {}) {
    const method = (init.method ?? 'GET').toUpperCase();
    const headers: Record<string, string> = {
      ...signatureHeaders(method, requestPath),
      ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(init.headers as Record<string, string> | undefined),
    };
    return fetch(`${baseUrl}${requestPath}`, { ...init, headers });
  }

  it('rejects unauthenticated and unsigned requests', async () => {
    expect((await fetch(`${baseUrl}/v1/health`)).status).toBe(401);
    const bearerOnly = await fetch(`${baseUrl}/v1/health`, { headers: { authorization: `Bearer ${TOKEN}` } });
    expect(bearerOnly.status).toBe(403);
  });

  it('rejects replayed nonce and tampered path signatures', async () => {
    const timestamp = String(Date.now());
    const nonce = randomUUID();
    const headers = { ...signatureHeaders('GET', '/v1/health', timestamp, nonce) };
    expect((await fetch(`${baseUrl}/v1/health`, { headers })).status).toBe(200);
    expect((await fetch(`${baseUrl}/v1/health`, { headers })).status).toBe(403);

    const tampered = signatureHeaders('GET', '/v1/health');
    expect((await fetch(`${baseUrl}/v1/other`, { headers: tampered })).status).toBe(403);
  });

  it('reports health and capabilities', async () => {
    const res = await agentFetch('/v1/health');
    expect(res.status).toBe(200);
    expect(res.headers.get('x-zenith-agent-protocol')).toBe('1');
    const body = (await res.json()) as {
      ok: boolean;
      capabilities: string[];
      protocolVersion: number;
      home: string;
      platform: string;
      drives: string[];
      shells: Array<{ id: string; label: string; path: string }>;
      defaultShell: string;
    };
    expect(body.ok).toBe(true);
    expect(body.protocolVersion).toBe(1);
    expect(typeof body.home).toBe('string');
    expect(typeof body.platform).toBe('string');
    expect(Array.isArray(body.drives)).toBe(true);
    expect(Array.isArray(body.shells)).toBe(true);
    expect(body.shells.length).toBeGreaterThan(0);
    expect(body.shells.some((shell) => shell.id === body.defaultShell)).toBe(true);
    expect(body.capabilities).toEqual(expect.arrayContaining(['system', 'exec', 'pty', 'fs', 'docker', 'net']));
  });

  it('executes network operations from the agent host', async () => {
    const interfacesRes = await agentFetch('/v1/net/op', {
      method: 'POST',
      body: JSON.stringify({ op: 'interfaces' }),
    });
    expect(interfacesRes.status).toBe(200);
    const interfaces = (await interfacesRes.json()) as Array<{ name: string; address: string; family: string }>;
    expect(Array.isArray(interfaces)).toBe(true);
    expect(interfaces.length).toBeGreaterThan(0);

    const server = net.createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address() as AddressInfo;
    try {
      const openRes = await agentFetch('/v1/net/op', {
        method: 'POST',
        body: JSON.stringify({ op: 'portCheck', host: '127.0.0.1', port: address.port }),
      });
      expect(openRes.status).toBe(200);
      expect(await openRes.json()).toMatchObject({ open: true });

      const closedRes = await agentFetch('/v1/net/op', {
        method: 'POST',
        body: JSON.stringify({ op: 'portCheck', host: '127.0.0.1', port: 1 }),
      });
      expect(closedRes.status).toBe(200);
      expect(await closedRes.json()).toMatchObject({ open: false });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('executes commands and returns stdout / non-zero exit codes', async () => {
    const ok = await agentFetch('/v1/exec', {
      method: 'POST',
      body: JSON.stringify({ file: process.execPath, args: ['-e', 'console.log("hello-agent")'] }),
    });
    expect(ok.status).toBe(200);
    const okBody = (await ok.json()) as { stdout: string; code: number | null; error?: string };
    expect(okBody.stdout).toContain('hello-agent');
    expect(okBody.code).toBe(0);
    expect(okBody.error).toBeUndefined();

    const nonZero = await agentFetch('/v1/exec', {
      method: 'POST',
      body: JSON.stringify({ file: process.execPath, args: ['-e', 'process.exit(3)'] }),
    });
    const nonZeroBody = (await nonZero.json()) as { code: number | null };
    expect(nonZeroBody.code).toBe(3);
  });

  it('enforces timeout and records error text', async () => {
    const res = await agentFetch('/v1/exec', {
      method: 'POST',
      body: JSON.stringify({
        file: process.execPath,
        args: ['-e', 'setTimeout(() => {}, 3000)'],
        timeoutMs: 100,
      }),
    });
    const body = (await res.json()) as { timedOut?: boolean; error?: string };
    expect(body.timedOut).toBe(true);
    expect(body.error).toContain('timed out');
  });

  it('streams exec output as ndjson events', async () => {
    const res = await agentFetch('/v1/exec-stream', {
      method: 'POST',
      body: JSON.stringify({ file: process.execPath, args: ['-e', 'process.stdout.write("stream-ok")'] }),
    });
    expect(res.status).toBe(200);
    const text = await res.text();
    const events = text
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { type: string; data?: string; code?: number });
    expect(events.some((event) => event.type === 'stdout' && event.data?.includes('stream-ok'))).toBe(true);
    expect(events.at(-1)).toMatchObject({ type: 'exit', code: 0 });
  });

  it('supports fs operations and streaming upload/download', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'host-agent-fs-'));
    try {
      const mkdir = await agentFetch('/v1/fs/op', {
        method: 'POST',
        body: JSON.stringify({ op: 'mkdir', path: dir, options: { recursive: true } }),
      });
      expect(mkdir.status).toBe(200);
      const filePath = path.join(dir, 'upload.txt');
      const uploadPath = `/v1/fs/upload?path=${encodeURIComponent(filePath)}&flag=wx`;
      const upload = await agentFetch(uploadPath, {
        method: 'PUT',
        body: 'hello-fs',
        headers: { 'content-type': 'text/plain' },
      });
      expect(upload.status).toBe(200);

      const downloadPath = `/v1/fs/download?path=${encodeURIComponent(filePath)}`;
      const download = await agentFetch(downloadPath);
      expect(download.status).toBe(200);
      expect(await download.text()).toBe('hello-fs');

      const read = await agentFetch('/v1/fs/op', {
        method: 'POST',
        body: JSON.stringify({ op: 'readFile', path: filePath }),
      });
      const readBody = (await read.json()) as { dataBase64: string };
      expect(Buffer.from(readBody.dataBase64, 'base64').toString('utf8')).toBe('hello-fs');

      const readdir = await agentFetch('/v1/fs/op', {
        method: 'POST',
        body: JSON.stringify({ op: 'readdir', path: dir, options: { withFileTypes: true } }),
      });
      const readdirBody = (await readdir.json()) as { entries: Array<{ name: string; type: string }> };
      expect(readdirBody.entries).toContainEqual(expect.objectContaining({ name: 'upload.txt', type: 'file' }));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('runs a short-lived pty session and replays output to late subscribers', async () => {
    const shell = process.platform === 'win32' ? process.env.ComSpec || 'cmd.exe' : '/bin/sh';
    const args = process.platform === 'win32' ? ['/c', 'echo pty-ok'] : ['-c', 'echo pty-ok'];
    const open = await agentFetch('/v1/pty/open', {
      method: 'POST',
      body: JSON.stringify({ sessionKey: 'test-pty-session-1', file: shell, args }),
    });
    expect(open.status).toBe(200);
    const opened = (await open.json()) as { sessionKey: string; pid: number };
    expect(opened.sessionKey).toBe('test-pty-session-1');
    expect(opened.pid).toBeGreaterThan(0);

    await new Promise((resolve) => setTimeout(resolve, 300));
    const stream = await agentFetch('/v1/pty/test-pty-session-1/stream?afterSeq=0');
    expect(stream.status).toBe(200);
    const text = await stream.text();
    const events = text
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { type: string; data?: string });
    expect(events.some((event) => event.type === 'data' && event.data?.includes('pty-ok'))).toBe(true);
    expect(events.at(-1)?.type).toBe('exit');
  });
});
