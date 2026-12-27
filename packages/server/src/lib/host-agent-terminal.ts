import { endSession, type TerminalProcess, type TerminalSession } from './terminal-session-registry';
import {
  killHostAgentPty,
  openHostAgentPty,
  resizeHostAgentPty,
  subscribeHostAgentPty,
  writeHostAgentPty,
  type HostAgentConnection,
  type HostAgentPtyStreamHandle,
} from './host-agent-client';
import logger from './logger';

export interface HostAgentTerminalInput {
  sessionKey?: string;
  file: string;
  args: readonly string[];
  cwd?: string;
  env?: Record<string, string>;
  cols: number;
  rows: number;
  onData: (data: string) => void;
  onExit: () => void;
  connection?: HostAgentConnection;
}

/**
 * 创建经 Host Agent 承载的本地终端代理。
 * PTY 实际运行在 Agent 进程中；本对象只转发输入、resize、kill 与输出事件。
 */
export async function createHostAgentTerminalProcess(input: HostAgentTerminalInput): Promise<TerminalProcess> {
  const opened = await openHostAgentPty(
    {
      ...(input.sessionKey ? { sessionKey: input.sessionKey } : {}),
      file: input.file,
      args: [...input.args],
      ...(input.cwd ? { cwd: input.cwd } : {}),
      ...(input.env ? { env: input.env } : {}),
      cols: input.cols,
      rows: input.rows,
    },
    input.connection,
  );

  let killed = false;
  let exitNotified = false;
  const notifyExit = () => {
    if (exitNotified || killed) return;
    exitNotified = true;
    input.onExit();
  };

  let stream: HostAgentPtyStreamHandle;
  try {
    stream = await subscribeHostAgentPty(
      opened.sessionKey,
      0,
      {
        onEvent: (event) => {
          if (killed) return;
          if (event.type === 'data') {
            input.onData(event.data);
          } else {
            notifyExit();
          }
        },
        onError: (error) => {
          if (killed) return;
          logger.warn('[host-agent] terminal stream error', error);
          notifyExit();
        },
        onClose: () => {
          if (killed) return;
          notifyExit();
        },
      },
      input.connection,
    );
  } catch (error) {
    await killHostAgentPty(opened.sessionKey, input.connection).catch(() => undefined);
    throw error;
  }

  let queue: Promise<void> = Promise.resolve();
  const enqueue = (task: () => Promise<void>) => {
    queue = queue.then(task).catch((error) => {
      logger.debug('[host-agent] terminal request failed', error);
    });
  };

  return {
    write: (data: string) => {
      if (killed) return;
      enqueue(() => writeHostAgentPty(opened.sessionKey, data, input.connection));
    },
    resize: (cols: number, rows: number) => {
      if (killed) return;
      enqueue(() => resizeHostAgentPty(opened.sessionKey, Math.max(1, cols), Math.max(1, rows), input.connection));
    },
    detach: () => {
      if (killed) return;
      killed = true;
      stream.abort();
    },
    kill: () => {
      if (killed) return;
      killed = true;
      stream.abort();
      enqueue(() => killHostAgentPty(opened.sessionKey, input.connection));
    },
  };
}

/** 重新 attach 到已存在的 Agent PTY 会话（跨 API 实例/断线接管） */
export async function attachHostAgentTerminalProcess(input: {
  sessionKey: string;
  connection?: HostAgentConnection;
  cols: number;
  rows: number;
  afterSeq?: number;
  onData: (data: string) => void;
  onExit: () => void;
}): Promise<TerminalProcess> {
  let killed = false;
  let exitNotified = false;
  const notifyExit = () => {
    if (exitNotified || killed) return;
    exitNotified = true;
    input.onExit();
  };
  const stream = await subscribeHostAgentPty(
    input.sessionKey,
    input.afterSeq ?? 0,
    {
      onEvent: (event) => {
        if (killed) return;
        if (event.type === 'data') input.onData(event.data);
        else notifyExit();
      },
      onError: () => notifyExit(),
      onClose: () => notifyExit(),
    },
    input.connection,
  );
  let queue = Promise.resolve();
  const enqueue = (task: () => Promise<void>) => {
    queue = queue.then(task).catch(() => undefined);
  };
  return {
    write: (data) => {
      if (killed) return;
      enqueue(() => writeHostAgentPty(input.sessionKey, data, input.connection));
    },
    resize: (cols, rows) => {
      if (killed) return;
      enqueue(() => resizeHostAgentPty(input.sessionKey, Math.max(1, cols), Math.max(1, rows), input.connection));
    },
    detach: () => {
      if (killed) return;
      killed = true;
      stream.abort();
    },
    kill: () => {
      if (killed) return;
      killed = true;
      stream.abort();
      enqueue(() => killHostAgentPty(input.sessionKey, input.connection));
    },
  };
}

/** 经 Host Agent 打开的远程托管主机终端：PTY 在远程 Agent 进程内运行 */
export async function createManagedHostAgentProcess(input: {
  connection: HostAgentConnection;
  hostLabel: string;
  cwd?: string;
  getSess: () => TerminalSession | null;
  emit: (data: string) => void;
}): Promise<{ process: TerminalProcess; label: string }> {
  const process = await createHostAgentTerminalProcess({
    file: 'default',
    args: [],
    ...(input.cwd?.startsWith('/') ? { cwd: input.cwd } : {}),
    cols: 80,
    rows: 24,
    onData: input.emit,
    onExit: () => {
      const session = input.getSess();
      if (!session) return;
      try {
        session.currentWs?.send(JSON.stringify({ type: 'terminal:exit' }));
        session.currentWs?.close(1000, 'Process exited');
      } catch {
        /* ignore */
      }
      endSession(session.sessionId, 'process_exited');
    },
    connection: input.connection,
  });
  return { process, label: `主机:${input.hostLabel}` };
}
