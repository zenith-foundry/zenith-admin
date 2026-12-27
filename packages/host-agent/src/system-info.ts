import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import * as os from 'node:os';
import path from 'node:path';
import type { HostAgentShellInfo } from '@zenith/shared/host-agent';

export interface HostAgentSystemInfo {
  platform: string;
  home: string;
  drives: string[];
  shells: HostAgentShellInfo[];
  defaultShell: string;
}

let cachedInfo: Promise<HostAgentSystemInfo> | null = null;

function readEtcShells(): string[] {
  try {
    return readFileSync('/etc/shells', 'utf8')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'));
  } catch {
    return [];
  }
}

function detectWslDistros(): string[] {
  try {
    const result = spawnSync('wsl.exe', ['-l', '-q'], { timeout: 3000, encoding: 'buffer', windowsHide: true });
    if (result.status !== 0 || !result.stdout) return [];
    return result.stdout
      .toString('utf16le')
      .replaceAll(/[\ufffd\0]/g, '')
      .replaceAll('\r', '')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

function detectWindowsShells(): { shells: HostAgentShellInfo[]; defaultShell: string } {
  const shells: HostAgentShellInfo[] = [
    { id: 'powershell', label: 'PowerShell', path: 'powershell.exe' },
    { id: 'cmd', label: 'Command Prompt', path: process.env.ComSpec || 'cmd.exe' },
  ];
  const gitBash = [
    process.env.ProgramFiles && path.win32.join(process.env.ProgramFiles, 'Git', 'bin', 'bash.exe'),
    process.env['ProgramFiles(x86)'] && path.win32.join(process.env['ProgramFiles(x86)'], 'Git', 'bin', 'bash.exe'),
    process.env.LOCALAPPDATA && path.win32.join(process.env.LOCALAPPDATA, 'Programs', 'Git', 'bin', 'bash.exe'),
  ]
    .filter((candidate): candidate is string => Boolean(candidate))
    .find((candidate) => existsSync(candidate));
  if (gitBash) shells.push({ id: 'bash', label: 'Git Bash', path: gitBash });
  const pwsh = ['pwsh.exe'].find((candidate) => existsSync(candidate));
  if (pwsh) shells.push({ id: 'pwsh', label: 'PowerShell 7', path: pwsh });
  for (const distro of detectWslDistros()) {
    shells.push({
      id: `wsl:${distro}`,
      label: `WSL: ${distro}`,
      path: 'wsl.exe',
      args: ['-d', distro, '--cd', '~', '--exec', 'bash', '-l'],
    });
  }
  return { shells, defaultShell: 'powershell' };
}

function detectPosixShells(): { shells: HostAgentShellInfo[]; defaultShell: string } {
  const known: Array<{ id: string; label: string; candidates: string[] }> = [
    { id: 'bash', label: 'Bash', candidates: ['/bin/bash', '/usr/bin/bash', '/usr/local/bin/bash'] },
    {
      id: 'zsh',
      label: 'Zsh',
      candidates: ['/bin/zsh', '/usr/bin/zsh', '/usr/local/bin/zsh', '/opt/homebrew/bin/zsh'],
    },
    { id: 'fish', label: 'Fish', candidates: ['/usr/bin/fish', '/usr/local/bin/fish', '/opt/homebrew/bin/fish'] },
    { id: 'sh', label: 'sh', candidates: ['/bin/sh', '/usr/bin/sh'] },
  ];
  const etcShells = readEtcShells();
  const shells: HostAgentShellInfo[] = [];
  for (const entry of known) {
    const found =
      entry.candidates.find((candidate) => existsSync(candidate)) ??
      etcShells.find((candidate) => candidate.endsWith(`/${entry.id}`));
    if (found) shells.push({ id: entry.id, label: entry.label, path: found });
  }
  if (shells.length === 0) shells.push({ id: 'sh', label: 'sh', path: '/bin/sh' });
  let defaultShell = shells[0].id;
  const envShell = process.env.SHELL;
  if (envShell) {
    const match = shells.find((shell) => shell.path === envShell || envShell.endsWith(`/${shell.id}`));
    if (match) defaultShell = match.id;
  } else if (shells.some((shell) => shell.id === 'bash')) {
    defaultShell = 'bash';
  }
  return { shells, defaultShell };
}

function detectWindowsDrives(): string[] {
  if (process.platform !== 'win32') return [];
  const drives: string[] = [];
  for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
    const root = `${letter}:\\`;
    try {
      if (existsSync(root)) drives.push(`${letter}:`);
    } catch {
      /* inaccessible drive */
    }
  }
  return drives;
}

function detectSystemInfo(): HostAgentSystemInfo {
  const platform = process.platform;
  const shellInfo = platform === 'win32' ? detectWindowsShells() : detectPosixShells();
  return {
    platform,
    home: os.homedir(),
    drives: detectWindowsDrives(),
    ...shellInfo,
  };
}

/** 宿主系统信息（platform/home/drives/shells）只探测一次并缓存 */
export function getHostAgentSystemInfo(): Promise<HostAgentSystemInfo> {
  cachedInfo ??= Promise.resolve()
    .then(detectSystemInfo)
    .catch((error) => {
      cachedInfo = null;
      throw error;
    });
  return cachedInfo;
}

export function resetHostAgentSystemInfoForTest(): void {
  cachedInfo = null;
}
