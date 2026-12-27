import type { TerminalProcess } from './terminal-session-registry';
import { createHostAgentTerminalProcess } from './host-agent-terminal';

/** Windows PowerShell 启动命令：通过 OSC 7 上报当前目录，供前端文件管理器跟随终端 cwd */
export const POWERSHELL_CWD_PROMPT = [
  "$global:__zenith_original_prompt = if (Test-Path function:\\prompt) { (Get-Command prompt).ScriptBlock } else { { 'PS ' + (Get-Location) + '> ' } };",
  'function global:prompt {',
  'try {',
  '$p = (Get-Location).ProviderPath;',
  'if (-not $p) { $p = (Get-Location).Path; }',
  "$u = [Uri]::EscapeDataString(($p -replace '\\\\', '/')).Replace('%2F', '/');",
  '[Console]::Write("$([char]27)]7;file://localhost/$u$([char]7)");',
  '} catch {}',
  '& $global:__zenith_original_prompt',
  '}',
].join(' ');

/** WSL bash 启动脚本：读取系统/用户 bashrc 并上报 OSC 7 当前目录 */
export const WSL_BASH_CWD_BOOTSTRAP = [
  'tmp="${TMPDIR:-/tmp}/zenith-terminal-rc-$$.bashrc"',
  'export ZENITH_TERMINAL_RC="$tmp"',
  'cat > "$tmp" <<\'__ZENITH_RC__\'',
  'if [ -f /etc/bash.bashrc ]; then . /etc/bash.bashrc; fi',
  'if [ -f ~/.bashrc ]; then . ~/.bashrc; fi',
  '__zenith_emit_cwd() { printf \'\\033]7;file://wsl%s\\007\' "$PWD"; }',
  'case ";${PROMPT_COMMAND:-};" in',
  '  *";__zenith_emit_cwd;"*) ;;',
  '  *) PROMPT_COMMAND="__zenith_emit_cwd${PROMPT_COMMAND:+;$PROMPT_COMMAND}" ;;',
  'esac',
  'if [ -n "${ZENITH_TERMINAL_RC:-}" ]; then rm -f "$ZENITH_TERMINAL_RC"; unset ZENITH_TERMINAL_RC; fi',
  '__ZENITH_RC__',
  'exec bash --rcfile "$tmp" -i',
].join('\n');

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
 * 创建本地 PTY 终端代理：PTY 固定运行在独立 Host Agent 进程中，
 * 核心 Server 进程不再加载 node-pty 原生绑定。
 */
export async function createLocalTerminalProcess(options: LocalTerminalOptions): Promise<TerminalProcess> {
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
