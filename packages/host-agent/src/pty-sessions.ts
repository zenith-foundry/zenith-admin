import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type { ServerResponse } from 'node:http';
import type { IPty } from 'node-pty';
import type {
  HostAgentPtyEvent,
  HostAgentPtyOpenRequest,
  HostAgentPtyOpenResult,
} from '@zenith/shared/host-agent';
import { isAllowedBinary } from './config';

export class HostAgentRequestError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
  ) {
    super(message);
    this.name = 'HostAgentRequestError';
  }
}

interface BufferedChunk {
  seq: number;
  data: string;
}

interface PtySession {
  key: string;
  pty: IPty;
  seq: number;
  buffer: BufferedChunk[];
  bufferBytes: number;
  subscribers: Set<ServerResponse>;
  idleTimer: NodeJS.Timeout | null;
  cleanupTimer: NodeJS.Timeout | null;
  exited: boolean;
  exitEvent: HostAgentPtyEvent | null;
}

export interface PtySessionManagerOptions {
  allowedShells: readonly string[];
  idleTtlMs: number;
  exitedRetentionMs: number;
  maxSessions: number;
  bufferBytes: number;
}

function sendEvent(res: ServerResponse, event: HostAgentPtyEvent): void {
  if (res.destroyed || res.writableEnded) return;
  try {
    res.write(`${JSON.stringify(event)}\n`);
  } catch {
    /* 连接已关闭 */
  }
}

export class PtySessionManager {
  private readonly sessions = new Map<string, PtySession>();

  constructor(private readonly options: PtySessionManagerOptions) {}

  get activeCount(): number {
    let count = 0;
    for (const session of this.sessions.values()) if (!session.exited) count += 1;
    return count;
  }

  async open(input: HostAgentPtyOpenRequest): Promise<HostAgentPtyOpenResult> {
    const sessionKey = input.sessionKey ?? randomUUID();
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(sessionKey)) {
      throw new HostAgentRequestError('Invalid sessionKey', 400);
    }
    if (this.sessions.has(sessionKey)) {
      throw new HostAgentRequestError(`PTY session already exists: ${sessionKey}`, 409);
    }
    if (this.activeCount >= this.options.maxSessions) {
      throw new HostAgentRequestError('PTY session quota exceeded', 429);
    }
    const requestedFile =
      input.file === 'default'
        ? process.platform === 'win32'
          ? process.env.ComSpec || 'cmd.exe'
          : process.env.SHELL || '/bin/sh'
        : input.file;
    if (!isAllowedBinary(requestedFile, this.options.allowedShells)) {
      throw new HostAgentRequestError(`Shell not allowed: ${requestedFile}`, 403);
    }
    if (input.cwd) {
      try {
        if (!fs.statSync(input.cwd).isDirectory()) {
          throw new HostAgentRequestError(`Working directory is not a directory: ${input.cwd}`, 400);
        }
      } catch (error) {
        if (error instanceof HostAgentRequestError) throw error;
        throw new HostAgentRequestError(`Working directory not found: ${input.cwd}`, 400);
      }
    }

    const ptyModule = await import('node-pty');
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries({ ...process.env, ...input.env })) {
      if (typeof value === 'string') env[key] = value;
    }
    const pty = ptyModule.spawn(requestedFile, input.args, {
      name: 'xterm-256color',
      cols: input.cols,
      rows: input.rows,
      ...(input.cwd ? { cwd: input.cwd } : {}),
      env,
    });

    const session: PtySession = {
      key: sessionKey,
      pty,
      seq: 0,
      buffer: [],
      bufferBytes: 0,
      subscribers: new Set(),
      idleTimer: null,
      cleanupTimer: null,
      exited: false,
      exitEvent: null,
    };
    this.sessions.set(sessionKey, session);
    this.scheduleIdle(session);

    pty.onData((data) => this.pushData(session, data));
    pty.onExit(({ exitCode, signal }) => this.handleExit(session, exitCode, signal));

    return { sessionKey, pid: pty.pid };
  }

  subscribe(key: string, afterSeq: number, res: ServerResponse): void {
    const session = this.sessions.get(key);
    if (!session) throw new HostAgentRequestError(`PTY session not found: ${key}`, 404);

    res.statusCode = 200;
    res.setHeader('content-type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('connection', 'keep-alive');
    res.flushHeaders?.();

    for (const chunk of session.buffer) {
      if (chunk.seq > afterSeq) sendEvent(res, { type: 'data', seq: chunk.seq, data: chunk.data });
    }
    if (session.exited) {
      if (session.exitEvent && session.exitEvent.seq > afterSeq) sendEvent(res, session.exitEvent);
      res.end();
      return;
    }

    this.clearIdle(session);
    session.subscribers.add(res);
    res.on('close', () => {
      session.subscribers.delete(res);
      if (!session.exited) {
        if (session.subscribers.size === 0) this.scheduleIdle(session);
      } else if (session.subscribers.size === 0) {
        this.scheduleCleanup(session);
      }
    });
  }

  write(key: string, data: string): void {
    const session = this.requireActive(key);
    try {
      session.pty.write(data);
    } catch (error) {
      throw new HostAgentRequestError(error instanceof Error ? error.message : String(error), 409);
    }
  }

  resize(key: string, cols: number, rows: number): void {
    const session = this.requireActive(key);
    try {
      session.pty.resize(cols, rows);
    } catch (error) {
      throw new HostAgentRequestError(error instanceof Error ? error.message : String(error), 409);
    }
  }

  kill(key: string): boolean {
    const session = this.sessions.get(key);
    if (!session) return false;
    if (session.exited) return true;
    try {
      session.pty.kill();
    } catch {
      this.handleExit(session, null, undefined);
    }
    return true;
  }

  dispose(): void {
    for (const session of this.sessions.values()) {
      this.clearTimers(session);
      if (!session.exited) {
        try {
          session.pty.kill();
        } catch {
          /* ignore */
        }
      }
      for (const subscriber of session.subscribers) {
        try {
          subscriber.end();
        } catch {
          /* ignore */
        }
      }
    }
    this.sessions.clear();
  }

  private requireActive(key: string): PtySession {
    const session = this.sessions.get(key);
    if (!session) throw new HostAgentRequestError(`PTY session not found: ${key}`, 404);
    if (session.exited) throw new HostAgentRequestError(`PTY session already exited: ${key}`, 409);
    return session;
  }

  private pushData(session: PtySession, data: string): void {
    if (session.exited) return;
    session.seq += 1;
    const chunk: BufferedChunk = { seq: session.seq, data };
    session.buffer.push(chunk);
    session.bufferBytes += Buffer.byteLength(data, 'utf8');
    while (session.bufferBytes > this.options.bufferBytes && session.buffer.length > 1) {
      const removed = session.buffer.shift();
      if (removed) session.bufferBytes -= Buffer.byteLength(removed.data, 'utf8');
    }
    const event: HostAgentPtyEvent = { type: 'data', seq: chunk.seq, data };
    for (const subscriber of session.subscribers) sendEvent(subscriber, event);
  }

  private handleExit(session: PtySession, exitCode: number | null, signal?: number): void {
    if (session.exited) return;
    session.exited = true;
    this.clearIdle(session);
    session.seq += 1;
    session.exitEvent = { type: 'exit', seq: session.seq, exitCode, ...(signal !== undefined ? { signal } : {}) };
    for (const subscriber of session.subscribers) {
      sendEvent(subscriber, session.exitEvent);
      try {
        subscriber.end();
      } catch {
        /* ignore */
      }
    }
    session.subscribers.clear();
    this.scheduleCleanup(session);
  }

  private scheduleIdle(session: PtySession): void {
    if (session.idleTimer || session.exited || session.subscribers.size > 0) return;
    session.idleTimer = setTimeout(() => {
      session.idleTimer = null;
      if (!session.exited) this.kill(session.key);
    }, this.options.idleTtlMs);
    session.idleTimer.unref?.();
  }

  private scheduleCleanup(session: PtySession): void {
    if (session.cleanupTimer) return;
    session.cleanupTimer = setTimeout(() => {
      session.cleanupTimer = null;
      if (this.sessions.get(session.key) === session) this.sessions.delete(session.key);
    }, this.options.exitedRetentionMs);
    session.cleanupTimer.unref?.();
  }

  private clearIdle(session: PtySession): void {
    if (session.idleTimer) {
      clearTimeout(session.idleTimer);
      session.idleTimer = null;
    }
  }

  private clearTimers(session: PtySession): void {
    this.clearIdle(session);
    if (session.cleanupTimer) {
      clearTimeout(session.cleanupTimer);
      session.cleanupTimer = null;
    }
  }
}
