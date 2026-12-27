/**
 * Host Agent 端到端验证：
 * - 真实启动 Host Agent 进程，经 Server 客户端走 HTTP 签名/协议头完成 exec、fs、PTY
 * - 生成临时 CA/服务端/客户端证书，验证 HTTPS + 双向 TLS
 * - 验证审计日志与未签名请求拒绝
 *
 * 运行：pnpm --filter @zenith/host-agent run build && pnpm --filter @zenith/server exec tsx scripts/e2e-host-agent.mts
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  HOST_AGENT_NONCE_HEADER,
  HOST_AGENT_PROTOCOL_HEADER,
  HOST_AGENT_SIGNATURE_HEADER,
  HOST_AGENT_TIMESTAMP_HEADER,
  hostAgentSignaturePayload,
} from '@zenith/shared/host-agent';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');
const agentEntry = path.join(repoRoot, 'packages/host-agent/dist/index.js');
if (!fs.existsSync(agentEntry)) {
  throw new Error('缺少 packages/host-agent/dist/index.js，请先运行 pnpm --filter @zenith/host-agent run build');
}

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-agent-e2e-'));
const token = `e2e-${randomUUID()}`;
const port = 34000 + Math.floor(Math.random() * 1000);
const baseUrl = `http://127.0.0.1:${port}`;
const auditLog = path.join(scratch, 'audit.jsonl');
const children: ChildProcess[] = [];

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function startAgent(env: Record<string, string>, expectListening: RegExp): Promise<void> {
  const child = spawn(process.execPath, [agentEntry], {
    cwd: path.join(repoRoot, 'packages/host-agent'),
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  children.push(child);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Host Agent 启动超时')), 15_000);
    let buffer = '';
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      if (expectListening.test(buffer)) {
        clearTimeout(timer);
        resolve();
      }
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Host Agent 提前退出 code=${code}: ${buffer.slice(-500)}`));
    });
  });
}

function stopAgent(child: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve();
      return;
    }
    child.once('exit', () => resolve());
    child.kill();
    setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        /* ignore */
      }
      resolve();
    }, 3000).unref();
  });
}

function runOpenssl(args: string[]): void {
  const result = spawnSync('openssl', args, { cwd: scratch, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`openssl ${args[0]} 失败: ${result.stderr || result.stdout}`);
}

function httpsHealth(url: string, headers: Record<string, string>, options: { ca?: Buffer; cert?: Buffer; key?: Buffer }): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = https.request(
      url,
      {
        method: 'GET',
        headers,
        ...(options.ca ? { ca: options.ca } : {}),
        ...(options.cert ? { cert: options.cert } : {}),
        ...(options.key ? { key: options.key } : {}),
        rejectUnauthorized: true,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

function signedHeaders(method: string, requestPath: string): Record<string, string> {
  const timestamp = String(Date.now());
  const nonce = randomUUID();
  const signature = createHmac('sha256', token).update(hostAgentSignaturePayload(method, requestPath, timestamp, nonce)).digest('hex');
  return {
    authorization: `Bearer ${token}`,
    [HOST_AGENT_TIMESTAMP_HEADER]: timestamp,
    [HOST_AGENT_NONCE_HEADER]: nonce,
    [HOST_AGENT_SIGNATURE_HEADER]: signature,
  };
}

async function main(): Promise<void> {
  await startAgent(
    {
      HOST_AGENT_TOKEN: token,
      HOST_AGENT_HOST: '127.0.0.1',
      HOST_AGENT_PORT: String(port),
      HOST_AGENT_AUDIT_LOG: auditLog,
      HOST_AGENT_IDLE_TTL_MS: '15000',
    },
    /listening on/,
  );

  process.env.HOST_AGENT_URL = baseUrl;
  process.env.HOST_AGENT_TOKEN = token;
  process.env.OPS_RUNTIME = 'agent';
  process.env.HOST_AGENT_REQUEST_TIMEOUT_MS = '15000';

  const client = await import('../src/lib/host-agent-client.ts');
  const { createRemoteHostFs } = await import('../src/lib/remote-agent-fs.ts');

  // 未签名请求必须被拒绝
  const unsigned = await fetch(`${baseUrl}/v1/health`);
  assert(unsigned.status === 401, `未签名请求应返回 401，实际 ${unsigned.status}`);

  const health = await client.getHostAgentHealth();
  assert(health.ok && health.protocolVersion === 1, '健康检查协议版本不符');
  assert(typeof health.home === 'string' && health.home.length > 0, '健康检查缺少 home');

  const execResult = await client.hostAgentExec({
    file: process.execPath,
    args: ['-e', 'process.stdout.write("exec-e2e-ok")'],
    timeoutMs: 5000,
  });
  assert(execResult.code === 0 && execResult.stdout.includes('exec-e2e-ok'), 'exec 结果不符');

  const fsClient = createRemoteHostFs({ baseUrl, token, requestTimeoutMs: 10_000 });
  const fsDir = path.join(scratch, 'fs');
  await fsClient.mkdir(fsDir, { recursive: true });
  const fsFile = path.join(fsDir, 'hello.txt');
  await fsClient.writeFile(fsFile, Buffer.from('fs-e2e-ok', 'utf8'));
  const readBack = (await fsClient.readFile(fsFile)).toString('utf8');
  assert(readBack === 'fs-e2e-ok', `fs 读写不一致: ${readBack}`);
  const listed = (await fsClient.readdir(fsDir)) as string[];
  assert(listed.includes('hello.txt'), 'fs 目录列表缺少 hello.txt');

  const shellFile = process.platform === 'win32' ? process.env.ComSpec || 'cmd.exe' : '/bin/sh';
  const shellArgs = process.platform === 'win32' ? ['/c', 'echo pty-e2e-ok'] : ['-c', 'echo pty-e2e-ok'];
  const opened = await client.openHostAgentPty({
    sessionKey: 'e2e-pty-session-1',
    file: shellFile,
    args: shellArgs,
    cols: 80,
    rows: 24,
  });
  assert(opened.pid > 0, 'PTY 未返回 pid');
  let ptyOutput = '';
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('PTY 等待退出超时')), 10_000);
    client
      .subscribeHostAgentPty(opened.sessionKey, 0, {
        onEvent: (event) => {
          if (event.type === 'data') ptyOutput += event.data;
          if (event.type === 'exit') {
            clearTimeout(timer);
            resolve();
          }
        },
        onError: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      })
      .catch((error) => {
        clearTimeout(timer);
        reject(error);
      });
  });
  assert(ptyOutput.includes('pty-e2e-ok'), `PTY 输出不符: ${ptyOutput.slice(-200)}`);

  await new Promise((resolve) => setTimeout(resolve, 150));
  assert(fs.existsSync(auditLog) && fs.readFileSync(auditLog, 'utf8').includes('/v1/exec'), '审计日志未记录 exec 请求');

  // HTTPS + mTLS 端到端
  const hasOpenssl = spawnSync('openssl', ['version'], { encoding: 'utf8' }).status === 0;
  if (hasOpenssl) {
    fs.writeFileSync(path.join(scratch, 'san.cnf'), 'subjectAltName=IP:127.0.0.1\n');
    runOpenssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ca.key', '-out', 'ca.crt', '-days', '1', '-subj', '/CN=Zenith E2E CA']);
    runOpenssl(['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'server.key', '-out', 'server.csr', '-subj', '/CN=127.0.0.1']);
    runOpenssl(['x509', '-req', '-in', 'server.csr', '-CA', 'ca.crt', '-CAkey', 'ca.key', '-CAcreateserial', '-out', 'server.crt', '-days', '1', '-extfile', 'san.cnf']);
    runOpenssl(['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'client.key', '-out', 'client.csr', '-subj', '/CN=zenith-server']);
    runOpenssl(['x509', '-req', '-in', 'client.csr', '-CA', 'ca.crt', '-CAkey', 'ca.key', '-CAcreateserial', '-out', 'client.crt', '-days', '1']);
    const cert = (name: string) => path.join(scratch, name);
    const tlsPort = port + 1;
    const tlsChild = spawn(process.execPath, [agentEntry], {
      cwd: path.join(repoRoot, 'packages/host-agent'),
      env: {
        ...process.env,
        HOST_AGENT_TOKEN: token,
        HOST_AGENT_HOST: '127.0.0.1',
        HOST_AGENT_PORT: String(tlsPort),
        HOST_AGENT_TLS_CERT: cert('server.crt'),
        HOST_AGENT_TLS_KEY: cert('server.key'),
        HOST_AGENT_TLS_CA: cert('ca.crt'),
        HOST_AGENT_REQUIRE_CLIENT_CERT: 'true',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    children.push(tlsChild);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('TLS Host Agent 启动超时')), 15_000);
      let buffer = '';
      const onData = (chunk: Buffer) => {
        buffer += chunk.toString('utf8');
        if (/listening on https:\/\//.test(buffer)) {
          clearTimeout(timer);
          resolve();
        }
      };
      tlsChild.stdout?.on('data', onData);
      tlsChild.stderr?.on('data', onData);
    });
    const tlsUrl = `https://127.0.0.1:${tlsPort}`;
    const ca = fs.readFileSync(cert('ca.crt'));
    const clientCert = fs.readFileSync(cert('client.crt'));
    const clientKey = fs.readFileSync(cert('client.key'));
    const headers = signedHeaders('GET', '/v1/health');
    const mtls = await httpsHealth(`${tlsUrl}/v1/health`, headers, { ca, cert: clientCert, key: clientKey });
    assert(mtls.status === 200, `mTLS health 状态不符: ${mtls.status}`);
    const mtlsBody = JSON.parse(mtls.body) as { ok?: boolean };
    assert(mtlsBody.ok === true, 'mTLS health 响应异常');
    let rejected = false;
    try {
      const noCert = await httpsHealth(`${tlsUrl}/v1/health`, signedHeaders('GET', '/v1/health'), { ca });
      rejected = noCert.status !== 200;
    } catch {
      rejected = true;
    }
    assert(rejected, '未提供客户端证书的 mTLS 请求应被拒绝');
    await stopAgent(tlsChild);
  } else {
    console.warn('[e2e-host-agent] openssl 不可用，跳过 HTTPS/mTLS 端到端用例');
  }

  await stopAgent(children[0]!);
  console.log('✔ Host Agent e2e 验证通过');
}

try {
  await main();
} finally {
  await Promise.all(children.map((child) => stopAgent(child)));
  fs.rmSync(scratch, { recursive: true, force: true });
}
