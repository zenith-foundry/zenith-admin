import { spawn } from 'node:child_process';
import type { HostAgentExecRequest, HostAgentExecResult, HostAgentExecStreamEvent } from '@zenith/shared/host-agent';

export interface ExecuteOptions {
  stream?: {
    onEvent: (event: HostAgentExecStreamEvent) => void;
  };
  signal?: AbortSignal;
  defaultTimeoutMs: number;
  defaultMaxBuffer: number;
}

function buildEnv(overrides: Record<string, string> | undefined): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  if (overrides) {
    for (const [key, value] of Object.entries(overrides)) env[key] = value;
  }
  return env;
}

/**
 * 执行 argv 命令并收集输出或实时转发流事件。
 * 非零退出码作为正常结果返回（含 code/stdout/stderr），由调用方映射为业务错误；
 * 超时、输出超限、进程无法启动则附带 error 文本。
 */
export function executeCommand(request: HostAgentExecRequest, options: ExecuteOptions): Promise<HostAgentExecResult> {
  const startedAt = Date.now();
  const timeoutMs = request.timeoutMs ?? options.defaultTimeoutMs;
  const maxBuffer = request.maxBuffer ?? options.defaultMaxBuffer;
  const effectiveTimeoutMs = timeoutMs === 0 ? null : timeoutMs;

  return new Promise((resolve) => {
    let settled = false;
    let timedOut = false;
    let outputExceeded = false;
    let errorText: string | undefined;
    let stdoutBytes = 0;
    let stderrBytes = 0;
    const stdoutChunks: string[] = [];
    const stderrChunks: string[] = [];

    const emit = (event: HostAgentExecStreamEvent) => {
      try {
        options.stream?.onEvent(event);
      } catch {
        /* 接收端已断开时由 HTTP 层取消，不影响子进程收尾 */
      }
    };

    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(request.file, request.args, {
        cwd: request.cwd,
        env: buildEnv(request.env),
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const result: HostAgentExecResult = {
        stdout: '',
        stderr: '',
        code: null,
        signal: null,
        durationMs: Date.now() - startedAt,
        error: message,
      };
      emit({ type: 'exit', code: null, signal: null, error: message });
      resolve(result);
      return;
    }

    const finish = (code: number | null, signal: NodeJS.Signals | null) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      if (outputExceeded) errorText ??= `Command output exceeded maxBuffer (${maxBuffer} bytes)`;
      if (timedOut) errorText ??= `Command timed out after ${effectiveTimeoutMs ?? timeoutMs}ms`;
      const result: HostAgentExecResult = {
        stdout: options.stream ? '' : stdoutChunks.join(''),
        stderr: options.stream ? '' : stderrChunks.join(''),
        code,
        signal,
        durationMs: Date.now() - startedAt,
        ...(timedOut ? { timedOut: true } : {}),
        ...(errorText ? { error: errorText } : {}),
      };
      emit({
        type: 'exit',
        code,
        signal,
        ...(timedOut ? { timedOut: true } : {}),
        ...(errorText ? { error: errorText } : {}),
      });
      resolve(result);
    };

    const stopChild = () => {
      try {
        child.kill();
      } catch {
        /* 已退出 */
      }
    };

    const onAbort = () => {
      stopChild();
      finish(null, null);
    };

    const timer =
      effectiveTimeoutMs === null
        ? null
        : setTimeout(() => {
            timedOut = true;
            stopChild();
          }, effectiveTimeoutMs);
    timer?.unref?.();

    if (options.signal) {
      if (options.signal.aborted) {
        onAbort();
        return;
      }
      options.signal.addEventListener('abort', onAbort, { once: true });
    }

    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');

    child.stdout?.on('data', (data: string) => {
      if (options.stream) {
        emit({ type: 'stdout', data });
        return;
      }
      stdoutBytes += Buffer.byteLength(data, 'utf8');
      if (stdoutBytes + stderrBytes > maxBuffer) {
        outputExceeded = true;
        stopChild();
        return;
      }
      stdoutChunks.push(data);
    });

    child.stderr?.on('data', (data: string) => {
      if (options.stream) {
        emit({ type: 'stderr', data });
        return;
      }
      stderrBytes += Buffer.byteLength(data, 'utf8');
      if (stdoutBytes + stderrBytes > maxBuffer) {
        outputExceeded = true;
        stopChild();
        return;
      }
      stderrChunks.push(data);
    });

    child.on('error', (error) => {
      errorText = error.message;
      finish(null, null);
    });

    child.on('close', (code, signal) => {
      finish(code, signal);
    });
  });
}
