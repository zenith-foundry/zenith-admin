import type { TerminalProcess } from './terminal-session-registry';
import { isHostAgentEnabled } from './host-agent-client';
import { createHostAgentTerminalProcess } from './host-agent-terminal';
import { loadPty } from './terminal-pty';

export interface LocalTerminalOptions {
  sessionKey: string;
  file: string;
  args: readonly string[];
  cwd: string;
  env?: Record<string, string>;
  cols: number;
  rows: number;
  onData: (data: string) => void;
  onExit: () => void;
}

/**
 * 创建本地 PTY 终端进程：Agent 模式下经独立 Host Agent 转发，local 模式保持进程内直连。
 */
export async function createLocalTerminalProcess(options: LocalTerminalOptions): Promise<TerminalProcess> {
  if (isHostAgentEnabled()) {
    return createHostAgentTerminalProcess({
      sessionKey: options.sessionKey,
      file: options.file,
      args: options.args,
      cwd: options.cwd,
      ...(options.env ? { env: options.env } : {}),
      cols: options.cols,
      rows: options.rows,
      onData: options.onData,
      onExit: options.onExit,
    });
  }

  const ptyProcess = (await loadPty()).spawn(options.file, [...options.args], {
    name: 'xterm-256color',
    cols: options.cols,
    rows: options.rows,
    cwd: options.cwd,
    env: options.env ? { ...process.env, ...options.env } : process.env,
  });
  ptyProcess.onData(options.onData);
  ptyProcess.onExit(options.onExit);
  return {
    write: (data) => ptyProcess.write(data),
    resize: (cols, rows) => ptyProcess.resize(Math.max(1, cols), Math.max(1, rows)),
    kill: () => {
      try {
        ptyProcess.kill();
      } catch {
        /* ignore */
      }
    },
    pid: ptyProcess.pid,
  };
}
