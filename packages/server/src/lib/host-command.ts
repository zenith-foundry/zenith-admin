import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { localExecutor } from './host-exec';
import { isHostAgentEnabled } from './host-agent-client';

const execFileAsync = promisify(execFile);

export interface HostExecFileOptions {
  timeout?: number;
  maxBuffer?: number;
  encoding?: string | null;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  windowsHide?: boolean;
}

/**
 * 统一命令执行入口：Agent 模式转发到 Host Agent（经 localExecutor 路由），本地模式使用 child_process.execFile。
 * 返回形状与 promisified execFile 一致（{ stdout, stderr }），非零退出抛出带 code/stdout/stderr 的错误。
 */
export async function execHostFile(
  file: string,
  args: readonly string[] = [],
  options: HostExecFileOptions = {},
): Promise<{ stdout: string; stderr: string }> {
  if (isHostAgentEnabled()) {
    const result = await localExecutor.exec(file, args, {
      ...(options.timeout ? { timeoutMs: options.timeout } : {}),
      ...(options.maxBuffer ? { maxBuffer: options.maxBuffer } : {}),
    });
    return { stdout: result.stdout, stderr: result.stderr };
  }
  const result = await execFileAsync(file, [...args], {
    ...options,
    encoding: 'utf8',
  });
  return { stdout: String(result.stdout ?? ''), stderr: String(result.stderr ?? '') };
}
