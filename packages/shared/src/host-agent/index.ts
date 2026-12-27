import * as z from 'zod';

/**
 * Host Agent 协议版本。Server 与 Agent 在握手时校验，主版本不一致直接拒绝。
 */
export const HOST_AGENT_PROTOCOL_VERSION = 1;

export const HOST_AGENT_CAPABILITIES = ['system', 'exec', 'pty'] as const;
export type HostAgentCapability = (typeof HOST_AGENT_CAPABILITIES)[number];

export const hostAgentHealthSchema = z.object({
  ok: z.literal(true),
  protocolVersion: z.number().int().positive(),
  version: z.string(),
  hostname: z.string(),
  platform: z.string(),
  arch: z.string(),
  pid: z.number().int().positive(),
  startedAt: z.string(),
  capabilities: z.array(z.enum(HOST_AGENT_CAPABILITIES)),
  activePtySessions: z.number().int().nonnegative(),
});
export type HostAgentHealth = z.infer<typeof hostAgentHealthSchema>;

const timeoutSchema = z.number().int().min(0).max(300_000);
const maxBufferSchema = z.number().int().positive().max(64 * 1024 * 1024);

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
  file: z.string().min(1),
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
});
export type HostAgentError = z.infer<typeof hostAgentErrorSchema>;
