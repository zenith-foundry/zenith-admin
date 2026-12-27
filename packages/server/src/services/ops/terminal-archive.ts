import { execFile } from 'node:child_process';
import { isHostAgentEnabled } from '../../lib/host-agent-client';
import { execHostFile } from '../../lib/host-command';

const EXEC_OPTS = { timeout: 180_000, maxBuffer: 64 * 1024 * 1024 } as const;

/** 取消归档操作时抛出，由任务处理器识别为「已取消」而非失败 */
export class ArchiveCancelledError extends Error {
  constructor() {
    super('操作已取消');
    this.name = 'ArchiveCancelledError';
  }
}

/**
 * 执行解压命令，支持协作式取消（本地模式）与 Host Agent 转发（Agent 模式）。
 */
export async function runArchiveCommand(
  file: string,
  args: string[],
  isCancelled?: () => Promise<boolean>,
): Promise<void> {
  if (isHostAgentEnabled()) {
    await execHostFile(file, args, EXEC_OPTS);
    return;
  }
  const child = execFile(file, args, EXEC_OPTS);
  let cancelled = false;
  let timer: ReturnType<typeof setInterval> | null = null;
  if (isCancelled) {
    timer = setInterval(() => {
      void isCancelled()
        .then((requested) => {
          if (!requested || cancelled) return;
          cancelled = true;
          child.kill('SIGTERM');
        })
        .catch(() => undefined);
    }, 2000);
    timer.unref();
  }
  try {
    await new Promise<void>((resolve, reject) => {
      child.on('error', reject);
      child.on('close', (code) => {
        if (cancelled) {
          reject(new ArchiveCancelledError());
          return;
        }
        if (code === 0) {
          resolve();
          return;
        }
        reject(new Error(`命令退出码 ${code}`));
      });
    });
  } finally {
    if (timer) clearInterval(timer);
  }
}
