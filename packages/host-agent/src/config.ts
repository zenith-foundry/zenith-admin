import path from 'node:path';

export interface HostAgentConfig {
  host: string;
  port: number;
  socketPath?: string;
  token: string;
  allowedShells: string[];
  allowedBinaries: string[];
  /** 允许访问的文件系统根目录；'*' 表示不限制（默认，兼容终端文件管理器） */
  allowedFsRoots: string[];
  dockerSocketPath?: string;
  tlsCertPath?: string;
  tlsKeyPath?: string;
  tlsCaPath?: string;
  requireClientCert: boolean;
  auditLogPath?: string;
  /** outbound 隧道模式：主动连接 Server 的隧道控制面地址（如 http://server:3304） */
  tunnelUrl?: string;
  tunnelHostId?: number;
  requestSkewMs: number;
  maxConcurrentExec: number;
  idleTtlMs: number;
  exitedRetentionMs: number;
  maxPtySessions: number;
  ptyBufferBytes: number;
  defaultExecTimeoutMs: number;
  defaultExecMaxBuffer: number;
  version: string;
}

function splitList(value: string | undefined): string[] | undefined {
  if (value === undefined) return undefined;
  const parts = value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts : undefined;
}

function defaultAllowedShells(): string[] {
  if (process.platform === 'win32') {
    return ['powershell.exe', 'pwsh.exe', 'cmd.exe', 'bash.exe', 'wsl.exe', 'docker.exe', 'psql.exe'];
  }
  return ['sh', 'bash', 'zsh', 'docker', 'psql'];
}

function positiveInt(value: string | undefined, fallback: number, min = 1): number {
  if (!value) return fallback;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min ? parsed : fallback;
}

export function loadHostAgentConfig(env: NodeJS.ProcessEnv = process.env): HostAgentConfig {
  const token = env.HOST_AGENT_TOKEN?.trim();
  if (!token) {
    throw new Error('HOST_AGENT_TOKEN is required');
  }
  const socketPath = env.HOST_AGENT_SOCKET?.trim() || undefined;
  const port = positiveInt(env.HOST_AGENT_PORT, 3302);
  return {
    host: env.HOST_AGENT_HOST?.trim() || '127.0.0.1',
    port,
    socketPath,
    token,
    allowedShells: splitList(env.HOST_AGENT_ALLOWED_SHELLS) ?? defaultAllowedShells(),
    allowedBinaries: splitList(env.HOST_AGENT_ALLOWED_BINARIES) ?? ['*'],
    allowedFsRoots: splitList(env.HOST_AGENT_ALLOWED_FS_ROOTS) ?? ['*'],
    dockerSocketPath: env.HOST_AGENT_DOCKER_SOCKET?.trim() || undefined,
    tlsCertPath: env.HOST_AGENT_TLS_CERT?.trim() || undefined,
    tlsKeyPath: env.HOST_AGENT_TLS_KEY?.trim() || undefined,
    tlsCaPath: env.HOST_AGENT_TLS_CA?.trim() || undefined,
    requireClientCert: env.HOST_AGENT_REQUIRE_CLIENT_CERT === 'true' || env.HOST_AGENT_REQUIRE_CLIENT_CERT === '1',
    auditLogPath: env.HOST_AGENT_AUDIT_LOG?.trim() || undefined,
    tunnelUrl: env.HOST_AGENT_TUNNEL_URL?.trim() || undefined,
    tunnelHostId: env.HOST_AGENT_TUNNEL_HOST_ID ? Number(env.HOST_AGENT_TUNNEL_HOST_ID) : undefined,
    requestSkewMs: positiveInt(env.HOST_AGENT_REQUEST_SKEW_MS, 60_000, 1000),
    maxConcurrentExec: positiveInt(env.HOST_AGENT_MAX_CONCURRENT_EXEC, 16, 1),
    idleTtlMs: positiveInt(env.HOST_AGENT_IDLE_TTL_MS, 5 * 60 * 1000, 1000),
    exitedRetentionMs: positiveInt(env.HOST_AGENT_EXITED_RETENTION_MS, 30 * 1000, 1000),
    maxPtySessions: positiveInt(env.HOST_AGENT_MAX_SESSIONS, 32),
    ptyBufferBytes: positiveInt(env.HOST_AGENT_PTY_BUFFER_BYTES, 128 * 1024, 1024),
    defaultExecTimeoutMs: positiveInt(env.HOST_AGENT_DEFAULT_EXEC_TIMEOUT_MS, 120_000, 1000),
    defaultExecMaxBuffer: positiveInt(env.HOST_AGENT_DEFAULT_EXEC_MAX_BUFFER, 4 * 1024 * 1024, 1024),
    version: env.npm_package_version || '0.0.0',
  };
}

export function isAllowedBinary(file: string, allowed: readonly string[]): boolean {
  if (allowed.includes('*')) return true;
  const normalized = file.replaceAll('\\', '/').toLowerCase();
  const base = path.posix.basename(normalized);
  return allowed.some((entry) => {
    const candidate = entry.replaceAll('\\', '/').toLowerCase();
    return candidate === base || candidate === normalized;
  });
}
