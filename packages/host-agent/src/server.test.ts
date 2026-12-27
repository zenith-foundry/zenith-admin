import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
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

  const authHeaders = { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' };

  it('rejects unauthenticated requests', async () => {
    const res = await fetch(`${baseUrl}/v1/health`);
    expect(res.status).toBe(401);
  });

  it('reports health and capabilities', async () => {
    const res = await fetch(`${baseUrl}/v1/health`, { headers: authHeaders });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; capabilities: string[]; protocolVersion: number };
    expect(body.ok).toBe(true);
    expect(body.protocolVersion).toBe(1);
    expect(body.capabilities).toEqual(expect.arrayContaining(['system', 'exec', 'pty']));
  });

  it('executes commands and returns stdout / non-zero exit codes', async () => {
    const ok = await fetch(`${baseUrl}/v1/exec`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ file: process.execPath, args: ['-e', 'console.log("hello-agent")'] }),
    });
    expect(ok.status).toBe(200);
    const okBody = (await ok.json()) as { stdout: string; code: number | null; error?: string };
    expect(okBody.stdout).toContain('hello-agent');
    expect(okBody.code).toBe(0);
    expect(okBody.error).toBeUndefined();

    const nonZero = await fetch(`${baseUrl}/v1/exec`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ file: process.execPath, args: ['-e', 'process.exit(3)'] }),
    });
    const nonZeroBody = (await nonZero.json()) as { code: number | null };
    expect(nonZeroBody.code).toBe(3);
  });

  it('enforces timeout and records error text', async () => {
    const res = await fetch(`${baseUrl}/v1/exec`, {
      method: 'POST',
      headers: authHeaders,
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
    const res = await fetch(`${baseUrl}/v1/exec-stream`, {
      method: 'POST',
      headers: authHeaders,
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
      const mkdir = await fetch(`${baseUrl}/v1/fs/op`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ op: 'mkdir', path: dir, options: { recursive: true } }),
      });
      expect(mkdir.status).toBe(200);
      const filePath = path.join(dir, 'upload.txt');
      const upload = await fetch(`${baseUrl}/v1/fs/upload?path=${encodeURIComponent(filePath)}&flag=wx`, {
        method: 'PUT',
        headers: { authorization: `Bearer ${TOKEN}` },
        body: 'hello-fs',
      });
      expect(upload.status).toBe(200);

      const download = await fetch(`${baseUrl}/v1/fs/download?path=${encodeURIComponent(filePath)}`, {
        headers: { authorization: `Bearer ${TOKEN}` },
      });
      expect(download.status).toBe(200);
      expect(await download.text()).toBe('hello-fs');

      const read = await fetch(`${baseUrl}/v1/fs/op`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ op: 'readFile', path: filePath }),
      });
      const readBody = (await read.json()) as { dataBase64: string };
      expect(Buffer.from(readBody.dataBase64, 'base64').toString('utf8')).toBe('hello-fs');

      const readdir = await fetch(`${baseUrl}/v1/fs/op`, {
        method: 'POST',
        headers: authHeaders,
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
    const open = await fetch(`${baseUrl}/v1/pty/open`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ sessionKey: 'test-pty-session-1', file: shell, args }),
    });
    expect(open.status).toBe(200);
    const opened = (await open.json()) as { sessionKey: string; pid: number };
    expect(opened.sessionKey).toBe('test-pty-session-1');
    expect(opened.pid).toBeGreaterThan(0);

    // 稍等进程退出，验证 exited 会话的输出与退出事件仍可重放
    await new Promise((resolve) => setTimeout(resolve, 300));
    const stream = await fetch(`${baseUrl}/v1/pty/test-pty-session-1/stream?afterSeq=0`, { headers: authHeaders });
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
