import * as z from 'zod';

/**
 * Host Agent 协议版本。Server 与 Agent 在握手时校验，主版本不一致直接拒绝。
 */
export const HOST_AGENT_PROTOCOL_VERSION = 1;

export const HOST_AGENT_CAPABILITIES = ['system', 'exec', 'pty', 'fs', 'docker', 'net'] as const;
export type HostAgentCapability = (typeof HOST_AGENT_CAPABILITIES)[number];

export const HOST_AGENT_PROTOCOL_HEADER = 'x-zenith-agent-protocol';
export const HOST_AGENT_TIMESTAMP_HEADER = 'x-zenith-agent-timestamp';
export const HOST_AGENT_NONCE_HEADER = 'x-zenith-agent-nonce';
export const HOST_AGENT_SIGNATURE_HEADER = 'x-zenith-agent-signature';

export function hostAgentSignaturePayload(method: string, path: string, timestamp: string, nonce: string): string {
  return `${method.toUpperCase()}\n${path}\n${timestamp}\n${nonce}`;
}

/** Agent 侧可用 Shell 条目（与 Web 终端 shell 列表契约一致） */
export const hostAgentShellInfoSchema = z.object({
  id: z.string(),
  label: z.string(),
  path: z.string(),
  args: z.array(z.string()).optional(),
});
export type HostAgentShellInfo = z.infer<typeof hostAgentShellInfoSchema>;

export const hostAgentHealthSchema = z.object({
  ok: z.literal(true),
  protocolVersion: z.number().int().positive(),
  version: z.string(),
  hostname: z.string(),
  home: z.string(),
  platform: z.string(),
  arch: z.string(),
  pid: z.number().int().positive(),
  startedAt: z.string(),
  capabilities: z.array(z.enum(HOST_AGENT_CAPABILITIES)),
  activePtySessions: z.number().int().nonnegative(),
  /** Windows 盘符列表（C:、D: 等），非 Windows 为空数组 */
  drives: z.array(z.string()),
  /** 目标主机可用 Shell，顺序与默认 shell 由 defaultShell 指定 */
  shells: z.array(hostAgentShellInfoSchema),
  defaultShell: z.string(),
});
export type HostAgentHealth = z.infer<typeof hostAgentHealthSchema>;

export const HOST_AGENT_NET_OPS = ['portCheck', 'dns', 'reverse', 'httpProbe', 'interfaces'] as const;
export type HostAgentNetOp = (typeof HOST_AGENT_NET_OPS)[number];
export const HOST_AGENT_DNS_RECORD_TYPES = ['A', 'AAAA', 'MX', 'TXT', 'NS', 'CNAME', 'SOA'] as const;

export const hostAgentNetRequestSchema = z.object({
  op: z.enum(HOST_AGENT_NET_OPS),
  host: z.string().min(1).max(253).optional(),
  port: z.number().int().min(1).max(65535).optional(),
  type: z.enum(HOST_AGENT_DNS_RECORD_TYPES).optional(),
  url: z.string().max(2048).optional(),
});
export type HostAgentNetRequest = z.infer<typeof hostAgentNetRequestSchema>;

export interface HostAgentPortCheckResult {
  open: boolean;
  latencyMs: number;
}

export interface HostAgentDnsResult {
  type: string;
  records: string[];
}

export interface HostAgentReverseDnsResult {
  hostnames: string[];
}

export interface HostAgentHttpProbeResult {
  ok: boolean;
  status: number;
  statusText: string;
  latencyMs: number;
  server: string | null;
  contentType: string | null;
  contentLength: string | null;
  redirectLocation: string | null;
  error: string | null;
}

export interface HostAgentNetworkInterface {
  name: string;
  address: string;
  netmask: string;
  family: string;
  mac: string;
  internal: boolean;
  cidr: string | null;
}

export type HostAgentNetResult =
  | HostAgentPortCheckResult
  | HostAgentDnsResult
  | HostAgentReverseDnsResult
  | HostAgentHttpProbeResult
  | HostAgentNetworkInterface[];

const timeoutSchema = z.number().int().min(0).max(300_000);
const maxBufferSchema = z
  .number()
  .int()
  .positive()
  .max(64 * 1024 * 1024);

export const hostAgentExecRequestSchema = z.object({
  file: z.string().min(1),
  args: z.array(z.string()).default([]),
  cwd: z.string().min(1).optional(),
  env: z.record(z.string(), z.string()).optional(),
  timeoutMs: timeoutSchema.optional(),
  maxBuffer: maxBufferSchema.optional(),
});
export type HostAgentExecRequest = z.infer<typeof hostAgentExecRequestSchema>;

export const hostAgentExecResultSchema = z.object({
  stdout: z.string(),
  stderr: z.string(),
  code: z.number().int().nullable(),
  signal: z.string().nullable().optional(),
  timedOut: z.boolean().optional(),
  durationMs: z.number().nonnegative().optional(),
  /** 进程无法启动（如 ENOENT）时的错误文本；非零退出码不算启动失败 */
  error: z.string().optional(),
});
export type HostAgentExecResult = z.infer<typeof hostAgentExecResultSchema>;

export type HostAgentExecStreamEvent =
  | { type: 'stdout' | 'stderr'; data: string }
  | { type: 'exit'; code: number | null; signal: string | null; timedOut?: boolean; error?: string };

export const hostAgentPtyOpenRequestSchema = z.object({
  sessionKey: z.string().min(8).max(128).optional(),
  /** 可执行文件路径；'default' 表示由 Agent 按操作系统默认 Shell 选择 */
  file: z.string().min(1).default('default'),
  args: z.array(z.string()).default([]),
  cwd: z.string().min(1).optional(),
  env: z.record(z.string(), z.string()).optional(),
  cols: z.number().int().min(1).max(1000).default(80),
  rows: z.number().int().min(1).max(500).default(24),
});
export type HostAgentPtyOpenRequest = z.infer<typeof hostAgentPtyOpenRequestSchema>;

export const hostAgentPtyOpenResultSchema = z.object({
  sessionKey: z.string(),
  pid: z.number().int().positive(),
});
export type HostAgentPtyOpenResult = z.infer<typeof hostAgentPtyOpenResultSchema>;

export type HostAgentPtyEvent =
  | { type: 'data'; seq: number; data: string }
  | { type: 'exit'; seq: number; exitCode: number | null; signal?: number };

export const hostAgentPtyInputSchema = z.object({ data: z.string() });
export const hostAgentPtyResizeSchema = z.object({
  cols: z.number().int().min(1).max(1000),
  rows: z.number().int().min(1).max(500),
});

export const hostAgentErrorSchema = z.object({
  error: z.string(),
  code: z.string().optional(),
});
export type HostAgentError = z.infer<typeof hostAgentErrorSchema>;

export const HOST_AGENT_FS_OPS = [
  'stat',
  'lstat',
  'readdir',
  'readFile',
  'writeFile',
  'mkdir',
  'rm',
  'rename',
  'cp',
  'unlink',
  'chmod',
  'access',
  'symlink',
  'realpath',
  'readlink',
  'appendFile',
] as const;
export const hostAgentFsOpSchema = z.enum(HOST_AGENT_FS_OPS);
export type HostAgentFsOp = z.infer<typeof hostAgentFsOpSchema>;

export const hostAgentFsRequestSchema = z.object({
  op: hostAgentFsOpSchema,
  path: z.string().min(1),
  path2: z.string().min(1).optional(),
  target: z.string().min(1).optional(),
  dataBase64: z.string().optional(),
  options: z.record(z.string(), z.unknown()).optional(),
});
export type HostAgentFsRequest = z.infer<typeof hostAgentFsRequestSchema>;

export const hostAgentDockerRequestSchema = z.object({
  action: z.string().min(1),
  payload: z.record(z.string(), z.unknown()).optional(),
});
export type HostAgentDockerRequest = z.infer<typeof hostAgentDockerRequestSchema>;
