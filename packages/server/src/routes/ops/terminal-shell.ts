import { POWERSHELL_CWD_PROMPT, WSL_BASH_CWD_BOOTSTRAP } from '../../lib/local-terminal';
import { listShells } from '../../services/ops/terminal-files.service';
import { parseDbTerminalShellType, resolveDbPsqlLaunch } from '../../services/ops/db-admin-terminal.service';

type DockerExecShell = {
  containerId: string;
  shellName: 'bash' | 'sh';
  shellPath: '/bin/bash' | '/bin/sh';
};

export function parseDockerExecShell(type: string | undefined): DockerExecShell | null {
  if (!type?.startsWith('docker-exec:')) return null;
  const raw = type.slice('docker-exec:'.length);
  const [containerId, shell = 'sh', extra] = raw.split(':');
  if (extra !== undefined) return null;
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(containerId)) return null;
  if (shell !== 'bash' && shell !== 'sh') return null;
  return {
    containerId,
    shellName: shell,
    shellPath: shell === 'bash' ? '/bin/bash' : '/bin/sh',
  };
}

/** 解析 shell id 对应的可执行文件、参数与预置环境/标签 */
export async function resolveShell(type: string | undefined): Promise<{
  file: string;
  args: string[];
  env?: Record<string, string>;
  label?: string;
}> {
  const dbMode = parseDbTerminalShellType(type);
  if (dbMode) return resolveDbPsqlLaunch(dbMode);
  if (type?.startsWith('docker-exec:')) {
    const dockerShell = parseDockerExecShell(type);
    if (!dockerShell) throw new Error('无效的 Docker 容器或 Shell');
    return {
      file: 'docker',
      args: [
        'exec',
        '-it',
        '-e',
        'TERM=xterm-256color',
        '-e',
        'PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
        dockerShell.containerId,
        dockerShell.shellPath,
      ],
    };
  }
  const { shells, defaultShell, platform } = await listShells();
  const id = type && shells.some((s) => s.id === type) ? type : defaultShell;
  const shell = shells.find((s) => s.id === id) ?? shells[0];
  if (!shell) throw new Error('系统未找到可用的 shell');
  if (platform === 'win32' && shell.id.startsWith('wsl:')) {
    const execIndex = shell.args?.indexOf('--exec') ?? -1;
    const prefixArgs = execIndex >= 0 ? shell.args!.slice(0, execIndex) : ['-d', shell.id.slice(4), '--cd', '~'];
    return { file: shell.path, args: [...prefixArgs, '--exec', 'bash', '-lc', WSL_BASH_CWD_BOOTSTRAP] };
  }
  if (shell.args?.length) return { file: shell.path, args: shell.args };
  if (platform === 'win32' && shell.id === 'powershell') {
    return { file: shell.path, args: ['-NoExit', '-Command', POWERSHELL_CWD_PROMPT] };
  }
  if (platform === 'win32' && shell.id === 'bash') {
    return { file: shell.path, args: ['--login', '-i'] };
  }
  return { file: shell.path, args: [] };
}
