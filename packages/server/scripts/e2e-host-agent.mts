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

async function waitFor(condition: () => boolean, timeoutMs: number, message: string): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  if (!condition()) throw new Error(message);
}

function withDbCredentials(url: string, username: string, password: string): string {
  const parsed = new URL(url);
  parsed.username = encodeURIComponent(username);
  parsed.password = encodeURIComponent(password);
  return parsed.toString();
}

async function verifyPlatformContracts(): Promise<void> {
  const processes = await import('../src/services/ops/processes.service.ts');
  const ports = await import('../src/services/ops/ports.service.ts');
  const dbTerminal = await import('../src/services/ops/db-admin-terminal.service.ts');
  assert(processes.buildWindowsProcessListScript().includes('Win32_Process'), 'Windows 进程列表脚本缺少 CIM 查询');
  const winProcesses = processes.parseWindowsProcessList(
    JSON.stringify({
      totalMemory: 1000,
      processes: [{ pid: 42, ppid: 1, name: 'node.exe', cpu: 1, memory: 100, threads: 2, command: 'node x.js' }],
    }),
    1000,
  );
  assert(
    winProcesses[0]?.pid === 42 && winProcesses[0].ppid === 1 && winProcesses[0].memoryPercent === 10,
    'Windows 进程解析分支失败',
  );
  const winPorts = ports.parseNetstatWindowsOutput(
    '  TCP    0.0.0.0:8443     0.0.0.0:0      LISTENING       88\n  UDP    0.0.0.0:5353     *:*                                    77\n',
  );
  assert(
    winPorts.length === 2 && winPorts[0].localPort === 8443 && winPorts[1].protocol === 'udp',
    'Windows 端口解析分支失败',
  );
  const credentialSql = dbTerminal.buildShortLivedDbRoleCreateSql({
    username: 'zenith_psql_contract',
    password: 'secret',
    mode: 'ro',
    readonlyRoleAvailable: true,
    expiresAt: '2026-12-27T10:02:00.000Z',
  });
  assert(
    credentialSql.includes('IN ROLE zenith_readonly') && credentialSql.includes('VALID UNTIL'),
    '短时数据库角色契约 SQL 缺少权限/有效期约束',
  );
}

async function verifyDbTerminalCredential(): Promise<void> {
  const adminUrl = process.env.E2E_DATABASE_ADMIN_URL?.trim();
  if (!adminUrl) {
    console.warn('[e2e-host-agent] E2E_DATABASE_ADMIN_URL 未设置，跳过 psql 短时凭据端到端用例');
    return;
  }
  process.env.DATABASE_URL ??= adminUrl;
  process.env.DATABASE_ADMIN_URL = adminUrl;
  const postgresModule = await import('postgres');
  const postgres = postgresModule.default;
  const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
  const { buildPsqlLaunch, buildShortLivedDbRoleDropSql, issueShortLivedDbCredential, parseDbTerminalShellType } =
    await import('../src/services/ops/db-admin-terminal.service.ts');
  await admin.unsafe(
    `DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'zenith_readonly') THEN
        CREATE ROLE zenith_readonly NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
      END IF;
    END $$`,
  );
  const ttlMs = 2500;
  const roCred = await issueShortLivedDbCredential('ro', true, { ttlMs });
  const rwCred = await issueShortLivedDbCredential('rw', false, { ttlMs });
  try {
    const roClient = postgres(withDbCredentials(adminUrl, roCred.username, roCred.password), {
      max: 1,
      onnotice: () => undefined,
      connection: { options: '-c default_transaction_read_only=on -c role=zenith_readonly' },
    });
    try {
      const [roCheck] = await roClient.unsafe(
        `select current_user as current_role, current_setting('transaction_read_only') as read_only`,
      );
      assert(
        roCheck.current_role === 'zenith_readonly',
        `只读短时角色未切换到 zenith_readonly: ${roCheck.current_role}`,
      );
      assert(roCheck.read_only === 'on', '只读短时会话未启用只读事务');
    } finally {
      await roClient.end({ timeout: 2 });
    }
    const roleFlags = await admin.unsafe(
      `select rolname, rolsuper from pg_roles where rolname in ($1, $2) order by rolname`,
      [roCred.username, rwCred.username],
    );
    const roFlag = roleFlags.find((row) => row.rolname === roCred.username);
    const rwFlag = roleFlags.find((row) => row.rolname === rwCred.username);
    assert(roFlag && roFlag.rolsuper === false, '只读短时角色不应为超级用户');
    assert(rwFlag && rwFlag.rolsuper === true, '读写短时角色应为超级用户');

    const rwClient = postgres(withDbCredentials(adminUrl, rwCred.username, rwCred.password), {
      max: 1,
      onnotice: () => undefined,
    });
    try {
      const [rwCheck] = await rwClient.unsafe('select current_user as current_role');
      assert(rwCheck.current_role === rwCred.username, '读写短时凭据登录失败');
    } finally {
      await rwClient.end({ timeout: 2 });
    }

    const roLaunch = buildPsqlLaunch(
      parseDbTerminalShellType('db-psql') ?? 'ro',
      process.env.PSQL_PATH || 'psql',
      { ...parseDbUrl(adminUrl), user: roCred.username, password: roCred.password },
      { readonlyRole: true, scope: { mode: 'platform' } },
    );
    const psqlAvailable = spawnSync(roLaunch.file, ['--version'], { encoding: 'utf8', windowsHide: true }).status === 0;
    if (psqlAvailable) {
      const psqlRun = spawnSync(
        roLaunch.file,
        [
          ...roLaunch.args,
          '-At',
          '-c',
          `select current_user || ':' || current_setting('default_transaction_read_only')`,
        ],
        { env: { ...process.env, ...roLaunch.env }, encoding: 'utf8', windowsHide: true, timeout: 10_000 },
      );
      assert(
        psqlRun.status === 0 && psqlRun.stdout.trim() === 'zenith_readonly:on',
        `psql 短时只读凭据登录失败: ${psqlRun.error?.message ?? psqlRun.stderr ?? psqlRun.stdout}`,
      );
    } else {
      console.warn('[e2e-host-agent] psql 可执行文件不可用，跳过 psql 进程验证');
    }
  } finally {
    await admin.unsafe(buildShortLivedDbRoleDropSql(roCred.username)).catch(() => undefined);
    await admin.unsafe(buildShortLivedDbRoleDropSql(rwCred.username)).catch(() => undefined);
  }
  await new Promise((resolve) => setTimeout(resolve, ttlMs + 1200));
  const remaining = await admin.unsafe(`select rolname from pg_roles where rolname in ($1, $2)`, [
    roCred.username,
    rwCred.username,
  ]);
  assert(remaining.length === 0, '短时数据库角色到期后未清理');
  let reused = false;
  const expiredClient = postgres(withDbCredentials(adminUrl, rwCred.username, rwCred.password), {
    max: 1,
    connect_timeout: 2,
    onnotice: () => undefined,
  });
  try {
    await expiredClient.unsafe('select 1');
  } catch {
    reused = true;
  } finally {
    await expiredClient.end({ timeout: 1 }).catch(() => undefined);
  }
  assert(reused, '过期短时数据库凭据不应可复用');
  await admin.end({ timeout: 2 });
}

async function verifyTerminalRestoreE2e(): Promise<void> {
  const adminUrl = process.env.E2E_DATABASE_ADMIN_URL?.trim();
  if (!adminUrl) return;
  const postgresModule = await import('postgres');
  const postgres = postgresModule.default;
  const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
  const sessionId = randomUUID();
  try {
    await admin.unsafe(`
      CREATE TABLE IF NOT EXISTS terminal_sessions (
        id uuid PRIMARY KEY,
        user_id integer NOT NULL,
        tenant_id integer,
        kind varchar(32) NOT NULL,
        target varchar(255) NOT NULL DEFAULT '',
        label varchar(255) NOT NULL DEFAULT '',
        client_ip varchar(64) NOT NULL DEFAULT '',
        node_id varchar(128) NOT NULL,
        state varchar(32) NOT NULL DEFAULT 'active',
        cols integer NOT NULL DEFAULT 80,
        rows integer NOT NULL DEFAULT 24,
        started_at timestamptz NOT NULL DEFAULT now(),
        last_activity_at timestamptz NOT NULL DEFAULT now(),
        ended_at timestamptz,
        end_reason varchar(32),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )`);
    await admin.unsafe(
      `insert into terminal_sessions (id, user_id, tenant_id, kind, target, label, client_ip, node_id, state, cols, rows)
       values ($1, 1, null, 'local', 'bash', 'bash', '127.0.0.1', 'e2e-old-node', 'detached', 80, 24)`,
      [sessionId],
    );
    const client = await import('../src/lib/host-agent-client.ts');
    const { withDbScope } = await import('../src/db/scope.ts');
    const { restoreTerminalSessionFromDb } = await import('../src/routes/ops/terminal-reattach.ts');
    const { NODE_ID, endSession } = await import('../src/lib/terminal-session-registry.ts');
    const echoScript =
      "process.stdin.setEncoding('utf8'); process.stdin.on('data', (d) => process.stdout.write('ECHO:' + d)); setInterval(() => {}, 1000);";
    await client.openHostAgentPty({
      sessionKey: sessionId,
      file: process.execPath,
      args: ['-e', echoScript],
      cols: 80,
      rows: 24,
    });
    const sent: string[] = [];
    const restored = await withDbScope({ mode: 'system', reason: 'e2e-terminal-restore' }, () =>
      restoreTerminalSessionFromDb({
        sessionId,
        userId: 1,
        username: 'e2e',
        tenantId: null,
        ws: {
          send: (data) => sent.push(data),
          close: () => undefined,
        },
      }),
    );
    assert(restored?.sessionId === sessionId, '跨 API 终端会话未能从数据库恢复 attach');
    restored.process.write('pong\r');
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline && !restored.outputBuffer.includes('ECHO:pong')) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert(
      restored.outputBuffer.includes('ECHO:pong'),
      `跨 API 恢复会话未收到 PTY 回显: ${restored.outputBuffer.slice(-200)}`,
    );
    const ownerRows = await admin.unsafe('select node_id, state from terminal_sessions where id = $1', [sessionId]);
    assert(
      ownerRows[0]?.node_id === NODE_ID && ownerRows[0]?.state === 'active',
      `恢复后的会话归属未更新: ${JSON.stringify(ownerRows[0])}`,
    );
    endSession(sessionId, 'process_exited');
  } finally {
    await admin.unsafe('delete from terminal_sessions where id = $1', [sessionId]).catch(() => undefined);
    await admin.end({ timeout: 2 });
    const { closeDb } = await import('../src/db/index.ts');
    await closeDb().catch(() => undefined);
  }
}

function parseDbUrl(url: string): {
  host: string;
  port: string;
  user: string;
  password: string;
  database: string;
  sslMode: string | null;
} {
  const parsed = new URL(url);
  return {
    host: parsed.hostname || 'localhost',
    port: parsed.port || '5432',
    user: decodeURIComponent(parsed.username || 'postgres'),
    password: decodeURIComponent(parsed.password || ''),
    database: decodeURIComponent(parsed.pathname.replace(/^\//, '')),
    sslMode: parsed.searchParams.get('sslmode'),
  };
}

function httpsHealth(
  url: string,
  headers: Record<string, string>,
  options: { ca?: Buffer; cert?: Buffer; key?: Buffer },
): Promise<{ status: number; body: string }> {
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
  const signature = createHmac('sha256', token)
    .update(hostAgentSignaturePayload(method, requestPath, timestamp, nonce))
    .digest('hex');
  return {
    authorization: `Bearer ${token}`,
    [HOST_AGENT_TIMESTAMP_HEADER]: timestamp,
    [HOST_AGENT_NONCE_HEADER]: nonce,
    [HOST_AGENT_SIGNATURE_HEADER]: signature,
  };
}

async function main(): Promise<void> {
  const e2eDbUrl = process.env.E2E_DATABASE_ADMIN_URL?.trim();
  if (e2eDbUrl) {
    process.env.DATABASE_ADMIN_URL = e2eDbUrl;
    process.env.DATABASE_URL ??= e2eDbUrl;
  }
  await startAgent(
    {
      HOST_AGENT_TOKEN: token,
      HOST_AGENT_HOST: '127.0.0.1',
      HOST_AGENT_PORT: String(port),
      HOST_AGENT_AUDIT_LOG: auditLog,
      HOST_AGENT_IDLE_TTL_MS: '15000',
      HOST_AGENT_ALLOWED_SHELLS: process.platform === 'win32' ? 'powershell.exe,cmd.exe,node.exe' : 'sh,bash,node',
    },
    /listening on/,
  );

  process.env.HOST_AGENT_URL = baseUrl;
  process.env.HOST_AGENT_TOKEN = token;
  process.env.OPS_RUNTIME = 'agent';
  process.env.HOST_AGENT_REQUEST_TIMEOUT_MS = '15000';

  const client = await import('../src/lib/host-agent-client.ts');
  const { createRemoteHostFs } = await import('../src/lib/remote-agent-fs.ts');
  const { attachHostAgentTerminalProcess } = await import('../src/lib/host-agent-terminal.ts');

  // Outbound 隧道：Agent 不开放入站端口，Server 经隧道代理访问
  const tunnelModule = await import('../src/lib/host-agent-tunnel.ts');
  let acceptedTunnelToken = token;
  const tunnel = await tunnelModule.startHostAgentTunnelService({
    host: '127.0.0.1',
    port: 0,
    proxyPort: 0,
    pollTimeoutMs: 2000,
    verifyToken: async (hostId, candidate) => hostId === 7 && candidate === acceptedTunnelToken,
  });
  try {
    await startAgent(
      {
        HOST_AGENT_TOKEN: token,
        HOST_AGENT_TUNNEL_URL: tunnel.tunnelUrl,
        HOST_AGENT_TUNNEL_HOST_ID: '7',
        HOST_AGENT_ALLOWED_SHELLS: process.platform === 'win32' ? 'powershell.exe,cmd.exe,node.exe' : 'sh,bash,node',
      },
      /outbound tunnel connected/,
    );
    const tunnelConnection = { baseUrl: tunnel.proxyBaseUrl(7), token, requestTimeoutMs: 10_000 };
    const tunnelHealth = await client.getHostAgentHealth(tunnelConnection);
    assert(tunnelHealth.ok, '隧道 Agent 健康检查失败');
    const tunnelExec = await client.hostAgentExec(
      { file: process.execPath, args: ['-e', 'process.stdout.write("tunnel-ok")'], timeoutMs: 5000 },
      tunnelConnection,
    );
    assert(tunnelExec.code === 0 && tunnelExec.stdout.includes('tunnel-ok'), '隧道 exec 失败');
    const tunnelFs = createRemoteHostFs(tunnelConnection);
    const tunnelDir = path.join(scratch, 'tunnel-fs');
    await tunnelFs.mkdir(tunnelDir, { recursive: true });
    await tunnelFs.writeFile(path.join(tunnelDir, 't.txt'), Buffer.from('tunnel-fs-ok'));
    assert(
      (await tunnelFs.readFile(path.join(tunnelDir, 't.txt'))).toString('utf8') === 'tunnel-fs-ok',
      '隧道 fs 失败',
    );

    // 凭证轮换/吊销：旧 Token 与活跃长轮询立即失效，新 Token 可重新建立隧道
    acceptedTunnelToken = 'rotated-tunnel-token';
    tunnel.revokeHost(7);
    const rejected = await fetch(`${tunnel.tunnelUrl}/tunnel/7/next`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert(rejected.status === 401, `旧隧道 Token 应被拒绝，实际 ${rejected.status}`);
    const rotatedToken = acceptedTunnelToken;
    await startAgent(
      {
        HOST_AGENT_TOKEN: rotatedToken,
        HOST_AGENT_TUNNEL_URL: tunnel.tunnelUrl,
        HOST_AGENT_TUNNEL_HOST_ID: '7',
        HOST_AGENT_ALLOWED_SHELLS: process.platform === 'win32' ? 'powershell.exe,cmd.exe,node.exe' : 'sh,bash,node',
      },
      /outbound tunnel connected/,
    );
    const rotatedConnection = { baseUrl: tunnel.proxyBaseUrl(7), token: rotatedToken, requestTimeoutMs: 10_000 };
    const rotatedHealth = await client.getHostAgentHealth(rotatedConnection);
    assert(rotatedHealth.ok, '轮换后的隧道 Agent 健康检查失败');

    // 多 API 实例终端接管：新实例按 sessionKey 重新 attach 既有 Agent PTY，重放/输入/resize/kill 生效
    const reattachKey = 'e2e-pty-reattach-1';
    const echoScript =
      "process.stdin.setEncoding('utf8'); process.stdin.on('data', (d) => process.stdout.write('ECHO:' + d)); setInterval(() => {}, 1000);";
    await client.openHostAgentPty(
      {
        sessionKey: reattachKey,
        file: process.execPath,
        args: ['-e', echoScript],
        cols: 80,
        rows: 24,
      },
      rotatedConnection,
    );
    const firstStream = await client.subscribeHostAgentPty(
      reattachKey,
      0,
      { onEvent: () => undefined },
      rotatedConnection,
    );
    firstStream.abort();
    let attachedOutput = '';
    const attached = await attachHostAgentTerminalProcess({
      sessionKey: reattachKey,
      connection: rotatedConnection,
      cols: 80,
      rows: 24,
      afterSeq: 0,
      onData: (data) => {
        attachedOutput += data;
      },
      onExit: () => undefined,
    });
    attached.resize(100, 30);
    attached.write('ping\r');
    await waitFor(
      () => attachedOutput.includes('ECHO:ping'),
      8000,
      `跨实例 PTY 接管未收到回显: ${attachedOutput.slice(-200)}`,
    );
    attached.kill();
    let killed = false;
    for (let attempt = 0; attempt < 40 && !killed; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      try {
        await client.writeHostAgentPty(reattachKey, 'probe', rotatedConnection);
      } catch {
        killed = true;
      }
    }
    assert(killed, '跨实例 PTY 接管 kill 后 Agent 会话仍可写入');
  } finally {
    await tunnel.close();
  }

  // 未签名请求必须被拒绝
  const unsigned = await fetch(`${baseUrl}/v1/health`);
  assert(unsigned.status === 401, `未签名请求应返回 401，实际 ${unsigned.status}`);

  const health = await client.getHostAgentHealth();
  assert(health.ok && health.protocolVersion === 1, '健康检查协议版本不符');
  assert(typeof health.home === 'string' && health.home.length > 0, '健康检查缺少 home');
  assert(Array.isArray(health.drives), '健康检查缺少 drives');
  assert(Array.isArray(health.shells) && health.shells.length > 0, '健康检查缺少 shells');
  assert(typeof health.defaultShell === 'string' && health.defaultShell.length > 0, '健康检查缺少 defaultShell');
  const netInterfaces = await client.hostAgentNetCall<Array<{ name: string; address: string }>>({ op: 'interfaces' });
  assert(netInterfaces.length > 0 && netInterfaces[0].address.length > 0, 'Agent 网络接口探测失败');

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
    runOpenssl([
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      'ca.key',
      '-out',
      'ca.crt',
      '-days',
      '1',
      '-subj',
      '/CN=Zenith E2E CA',
    ]);
    runOpenssl([
      'req',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      'server.key',
      '-out',
      'server.csr',
      '-subj',
      '/CN=127.0.0.1',
    ]);
    runOpenssl([
      'x509',
      '-req',
      '-in',
      'server.csr',
      '-CA',
      'ca.crt',
      '-CAkey',
      'ca.key',
      '-CAcreateserial',
      '-out',
      'server.crt',
      '-days',
      '1',
      '-extfile',
      'san.cnf',
    ]);
    runOpenssl([
      'req',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      'client.key',
      '-out',
      'client.csr',
      '-subj',
      '/CN=zenith-server',
    ]);
    runOpenssl([
      'x509',
      '-req',
      '-in',
      'client.csr',
      '-CA',
      'ca.crt',
      '-CAkey',
      'ca.key',
      '-CAcreateserial',
      '-out',
      'client.crt',
      '-days',
      '1',
    ]);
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

  await verifyPlatformContracts();
  await verifyDbTerminalCredential();
  await verifyTerminalRestoreE2e();

  await stopAgent(children[0]!);
  console.log('✔ Host Agent e2e 验证通过（含 outbound 隧道、凭证轮换吊销、PTY 接管、Windows 契约与短时 psql 凭据）');
}

try {
  await main();
} finally {
  await Promise.all(children.map((child) => stopAgent(child)));
  fs.rmSync(scratch, { recursive: true, force: true });
}
