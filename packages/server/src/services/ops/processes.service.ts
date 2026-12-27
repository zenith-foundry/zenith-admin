import os from 'node:os';
import { HTTPException } from 'hono/http-exception';
import { formatDateTime } from '../../lib/datetime';
import { execHostFile as execFileAsync } from '../../lib/host-command';
import { localExecutor, resolveExecutor, getRemoteHostPlatform, type HostExecutor } from '../../lib/host-exec';
import type { ProcessInfo, ProcessListResponse, ProcessNetConn, SetProcessPriorityInput } from '@zenith/shared/ops';

const MAX_BUFFER = 20 * 1024 * 1024;
const PORTS_TTL = 15_000;

interface ExecFileOptions {
  timeout?: number;
  maxBuffer?: number;
}

/** 本地走 host-command（兼容 Agent 转发），远端走目标主机 HostExecutor */
async function execOnTarget(
  executor: HostExecutor | undefined,
  file: string,
  args: readonly string[],
  options: ExecFileOptions = {},
): Promise<{ stdout: string; stderr: string }> {
  if (!executor) return execFileAsync(file, args, options);
  return executor.exec(file, args, {
    ...(options.timeout ? { timeoutMs: options.timeout } : {}),
    ...(options.maxBuffer ? { maxBuffer: options.maxBuffer } : {}),
  });
}

// ─── 端口缓存（每 15 秒刷新一次，避免 SSE 每帧都调 netstat）─────────────────
const portsCaches = new Map<string, { map: Map<number, string>; at: number }>();

export function parseWindowsPortsByPidJson(output: string): Map<number, string> {
  const map = new Map<number, string>();
  const raw = JSON.parse(output.trim() || '[]') as unknown;
  const arr = Array.isArray(raw) ? raw : raw ? [raw] : [];
  for (const item of arr) {
    if (typeof item !== 'object' || item === null) continue;
    const record = item as { LocalPort?: number; OwningProcess?: number };
    const pid = Number(record.OwningProcess);
    const port = Number(record.LocalPort);
    if (pid > 0 && port > 0) {
      const existing = map.get(pid);
      map.set(pid, existing ? `${existing}, ${port}` : String(port));
    }
  }
  return map;
}

async function fetchPortsByPid(executor: HostExecutor, platform: string): Promise<Map<number, string>> {
  const map = new Map<number, string>();
  try {
    if (platform === 'win32') {
      const { stdout } = await execOnTarget(
        executor,
        'powershell',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          'Get-NetTCPConnection -State Listen | Select-Object LocalPort,OwningProcess | ConvertTo-Json -Compress',
        ],
        { maxBuffer: 2 * 1024 * 1024, timeout: 8000 },
      );
      return parseWindowsPortsByPidJson(stdout);
    }
    if (platform === 'darwin') {
      const { stdout } = await execOnTarget(executor, 'lsof', ['-i', '-n', '-P'], {
        maxBuffer: 4 * 1024 * 1024,
        timeout: 8000,
      });
      for (const line of stdout.split('\n')) {
        if (!line.includes('(LISTEN)') && !line.includes('UDP')) continue;
        const parts = line.trim().split(/\s+/);
        const pid = Number.parseInt(parts[1] ?? '', 10);
        const addr = parts[8] ?? '';
        const portMatch = addr.match(/:(\d+)$/);
        if (Number.isNaN(pid) || !portMatch) continue;
        const port = portMatch[1];
        const existing = map.get(pid);
        if (!existing?.includes(port)) map.set(pid, existing ? `${existing}, ${port}` : port);
      }
      return map;
    }
    const { stdout } = await execOnTarget(executor, 'ss', ['-tlnpH'], { maxBuffer: 4 * 1024 * 1024, timeout: 8000 });
    for (const line of stdout.split('\n')) {
      const portMatch = line.match(/:(\d+)\s/);
      const pidMatch = line.match(/pid=(\d+)/);
      if (!portMatch || !pidMatch) continue;
      const pid = Number.parseInt(pidMatch[1], 10);
      const port = portMatch[1];
      const existing = map.get(pid);
      if (!existing?.includes(port)) map.set(pid, existing ? `${existing}, ${port}` : port);
    }
  } catch {
    /* best-effort */
  }
  return map;
}

async function getPortsByPid(executor: HostExecutor, platform: string, cacheKey: string): Promise<Map<number, string>> {
  const cached = portsCaches.get(cacheKey);
  if (cached && Date.now() - cached.at < PORTS_TTL) return cached.map;
  const map = await fetchPortsByPid(executor, platform);
  portsCaches.set(cacheKey, { map, at: Date.now() });
  return map;
}

function mapUnixState(stat: string): string {
  if (!stat) return 'unknown';
  switch (stat.charAt(0).toUpperCase()) {
    case 'R':
      return 'running';
    case 'S':
      return 'sleeping';
    case 'D':
      return 'disk-sleep';
    case 'T':
      return 'stopped';
    case 'Z':
      return 'zombie';
    case 'I':
      return 'idle';
    default:
      return 'unknown';
  }
}

/** 解析 POSIX ps 输出；导出供多主机解析单测复用 */
export function parseUnixProcessList(stdout: string): ProcessInfo[] {
  const lines = stdout.split('\n').filter((s) => s.trim().length > 0);
  const result: ProcessInfo[] = [];
  for (const line of lines) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 10) continue;
    const [pidStr, ppidStr, user, stat, cpuStr, memStr, rssStr, nlwpStr, niStr, ...nameParts] = parts;
    const pid = Number.parseInt(pidStr, 10);
    if (Number.isNaN(pid) || pid <= 0) continue;
    result.push({
      pid,
      ppid: Number.parseInt(ppidStr, 10) || 0,
      user: user || '',
      name: nameParts.join(' ') || pidStr,
      status: mapUnixState(stat),
      cpu: Number.parseFloat(cpuStr) || 0,
      memoryPercent: Number.parseFloat(memStr) || 0,
      memory: (Number.parseInt(rssStr, 10) || 0) * 1024,
      startTime: null,
      command: nameParts.join(' ') || '',
      threads: Number.parseInt(nlwpStr, 10) || 1,
      nice: Number.parseInt(niStr, 10),
      priorityClass: null,
      ports: null,
      connections: null,
    });
  }
  return result;
}

/** 构造 Windows 目标 PowerShell 进程列表脚本（导出供单测校验平台分支） */
export function buildWindowsProcessListScript(): string {
  return `
$ErrorActionPreference = "SilentlyContinue"
$total = (Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory
$cim = @{}
foreach ($c in (Get-CimInstance Win32_Process)) { $cim[[int]$c.ProcessId] = $c }
$items = @(Get-Process | ForEach-Object {
  $c = $cim[[int]$_.Id]
  $cpu = if ($null -eq $_.CPU) { 0 } else { [Math]::Round($_.CPU, 2) }
  $startTime = ""
  try { if ($_.StartTime) { $startTime = $_.StartTime.ToString("yyyy-MM-dd HH:mm:ss") } } catch {}
  $priority = "Normal"
  try { $priority = $_.PriorityClass.ToString() } catch {}
  $command = if ($c -and $c.CommandLine) { $c.CommandLine } else { $_.Name }
  [PSCustomObject]@{
    pid = $_.Id
    ppid = if ($c) { [int]$c.ParentProcessId } else { 0 }
    name = $_.Name
    cpu = $cpu
    memory = $_.WorkingSet64
    threads = $_.Threads.Count
    startTime = $startTime
    command = $command
    priorityClass = $priority
  }
})
[PSCustomObject]@{ totalMemory = [int64]$total; processes = $items } | ConvertTo-Json -Depth 4 -Compress
`.trim();
}

/** 解析 Windows PowerShell JSON 进程列表；导出供单测与平台契约验证 */
export function parseWindowsProcessList(output: string, fallbackTotalMem = os.totalmem()): ProcessInfo[] {
  if (!output.trim()) return [];
  const parsed = JSON.parse(output) as unknown;
  let records: unknown[];
  let totalMem = fallbackTotalMem;
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && 'processes' in parsed) {
    const wrapper = parsed as { totalMemory?: unknown; processes?: unknown };
    totalMem = Number(wrapper.totalMemory) || fallbackTotalMem;
    records = Array.isArray(wrapper.processes) ? wrapper.processes : wrapper.processes ? [wrapper.processes] : [];
  } else if (Array.isArray(parsed)) {
    records = parsed;
  } else {
    records = parsed ? [parsed] : [];
  }
  return records
    .filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
    .map((p) => {
      const mem = Number(p.memory) || 0;
      const name = typeof p.name === 'string' ? p.name : '';
      const startTime = typeof p.startTime === 'string' && p.startTime ? p.startTime : null;
      const priorityClass = typeof p.priorityClass === 'string' ? p.priorityClass : 'Normal';
      const command = typeof p.command === 'string' && p.command ? p.command : name;
      return {
        pid: Number(p.pid) || 0,
        ppid: Number(p.ppid) || 0,
        user: '',
        name,
        status: 'running',
        cpu: Number(p.cpu) || 0,
        memoryPercent: totalMem > 0 ? Math.round((mem / totalMem) * 10000) / 100 : 0,
        memory: mem,
        startTime,
        command,
        threads: Number(p.threads) || 1,
        nice: null,
        priorityClass,
        ports: null,
        connections: null,
      };
    })
    .filter((p) => p.pid > 0);
}

async function listProcessesUnix(executor: HostExecutor = localExecutor): Promise<ProcessInfo[]> {
  const fields = 'pid=,ppid=,user=,stat=,%cpu=,%mem=,rss=,nlwp=,ni=,comm=';
  try {
    const { stdout } = await executor.exec('ps', ['-ax', '-o', fields], { maxBuffer: MAX_BUFFER });
    return parseUnixProcessList(stdout);
  } catch (err) {
    throw new HTTPException(500, { message: `获取进程列表失败: ${String(err)}` });
  }
}

async function listProcessesWindows(executor: HostExecutor = localExecutor): Promise<ProcessInfo[]> {
  try {
    const { stdout } = await executor.exec(
      'powershell',
      ['-NoProfile', '-NonInteractive', '-Command', buildWindowsProcessListScript()],
      {
        maxBuffer: MAX_BUFFER,
        timeoutMs: 15_000,
      },
    );
    return parseWindowsProcessList(stdout);
  } catch (err) {
    throw new HTTPException(500, { message: `获取进程列表失败: ${String(err)}` });
  }
}

export async function listProcesses(hostId?: number | null): Promise<ProcessListResponse> {
  const timestamp = formatDateTime(new Date());
  const platform = await getRemoteHostPlatform(hostId);
  const executor = hostId != null ? await resolveExecutor(hostId) : localExecutor;
  const cacheKey = `${hostId ?? 'local'}:${platform}`;
  const [processes, portsMap] = await Promise.all([
    platform === 'win32' ? listProcessesWindows(executor) : listProcessesUnix(executor),
    getPortsByPid(executor, platform, cacheKey),
  ]);
  for (const processItem of processes) {
    processItem.ports = portsMap.get(processItem.pid) ?? null;
  }
  return { platform, processes, total: processes.length, timestamp };
}

export function parseWindowsConnectionsJson(output: string): ProcessNetConn[] {
  const raw = JSON.parse(output.trim() || '[]') as unknown;
  const arr = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return arr
    .filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
    .map((r) => {
      const la = typeof r.LocalAddress === 'string' ? r.LocalAddress : '';
      const ra = typeof r.RemoteAddress === 'string' ? r.RemoteAddress : '';
      const state = typeof r.State === 'string' ? r.State : typeof r.State === 'number' ? String(r.State) : '';
      return {
        localAddr: la,
        localPort: Number(r.LocalPort) || 0,
        remoteAddr: ra,
        remotePort: Number(r.RemotePort) || 0,
        state,
        protocol: 'tcp',
      };
    });
}

async function getConnectionsByPid(
  pid: number,
  platform: string,
  executor: HostExecutor,
): Promise<ProcessNetConn[] | null> {
  try {
    if (platform === 'win32') {
      const { stdout } = await executor.exec(
        'powershell',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `Get-NetTCPConnection -OwningProcess ${pid} -ErrorAction SilentlyContinue | Select-Object LocalAddress,LocalPort,RemoteAddress,RemotePort,State | ConvertTo-Json -Compress`,
        ],
        { maxBuffer: 512 * 1024, timeoutMs: 8000 },
      );
      return parseWindowsConnectionsJson(stdout);
    }
    if (platform === 'darwin') {
      const { stdout } = await executor.exec('lsof', ['-i', '-n', '-P', '-p', String(pid)], {
        maxBuffer: 512 * 1024,
        timeoutMs: 6000,
      });
      const conns: ProcessNetConn[] = [];
      for (const line of stdout.split('\n').slice(1)) {
        const parts = line.trim().split(/\s+/);
        if (parts.length < 9) continue;
        const proto = (parts[7] ?? '').toLowerCase();
        const addr = parts[8] ?? '';
        const state = (parts[9] ?? '').replace(/[()]/g, '');
        const [localFull = '', remoteFull = ''] = addr.includes('->') ? addr.split('->') : [addr, ''];
        conns.push({
          localAddr: localFull,
          localPort: Number(localFull.split(':').pop()) || 0,
          remoteAddr: remoteFull,
          remotePort: Number(remoteFull.split(':').pop()) || 0,
          state,
          protocol: proto.includes('6') ? 'tcp6' : 'tcp',
        });
      }
      return conns;
    }
    const { stdout } = await executor.exec('ss', ['-ntp', `( pid = ${pid} )`], {
      maxBuffer: 512 * 1024,
      timeoutMs: 6000,
    });
    const conns: ProcessNetConn[] = [];
    for (const line of stdout.split('\n').slice(1)) {
      const parts = line.trim().split(/\s+/);
      if (parts.length < 5) continue;
      const state = parts[0] ?? '';
      const local = parts[3] ?? '';
      const remote = parts[4] ?? '';
      conns.push({
        localAddr: local,
        localPort: Number(local.split(':').pop()) || 0,
        remoteAddr: remote,
        remotePort: Number(remote.split(':').pop()) || 0,
        state,
        protocol: 'tcp',
      });
    }
    return conns;
  } catch {
    return null;
  }
}

async function getProcessDetailUnix(
  pid: number,
  platform: string,
  executor: HostExecutor,
  cacheKey: string,
): Promise<ProcessInfo> {
  const fields = 'pid=,ppid=,user=,stat=,%cpu=,%mem=,rss=,nlwp=,ni=,comm=';
  try {
    const [mainResult, lstartResult, cmdResult, cwdResult, envResult, connections, portsMap] = await Promise.all([
      executor.exec('ps', ['-p', String(pid), '-o', fields], { maxBuffer: 1024 * 1024 }),
      executor.exec('ps', ['-p', String(pid), '-o', 'lstart='], { maxBuffer: 64 * 1024 }).catch(() => null),
      executor.exec('ps', ['-p', String(pid), '-o', 'command='], { maxBuffer: 256 * 1024 }).catch(() => null),
      platform === 'linux'
        ? executor.exec('readlink', ['-f', `/proc/${pid}/cwd`]).catch(() => null)
        : Promise.resolve(null),
      platform === 'linux'
        ? executor.exec('cat', [`/proc/${pid}/environ`], { maxBuffer: 1024 * 1024 }).catch(() => null)
        : Promise.resolve(null),
      getConnectionsByPid(pid, platform, executor).catch(() => null),
      getPortsByPid(executor, platform, cacheKey).catch(() => new Map<number, string>()),
    ]);
    const processItem = parseUnixProcessList(mainResult.stdout)[0];
    if (!processItem) throw new HTTPException(404, { message: `进程 ${pid} 不存在` });
    if (lstartResult) {
      const date = new Date(lstartResult.stdout.trim());
      if (!Number.isNaN(date.getTime())) processItem.startTime = formatDateTime(date);
    }
    if (cmdResult) processItem.command = cmdResult.stdout.trim() || processItem.command;
    processItem.cwd = cwdResult ? cwdResult.stdout.trim() || null : null;
    if (envResult) {
      const env: Record<string, string> = {};
      for (const pair of envResult.stdout.split('\0')) {
        const index = pair.indexOf('=');
        if (index > 0) env[pair.slice(0, index)] = pair.slice(index + 1);
      }
      processItem.env = Object.keys(env).length > 0 ? env : null;
    } else {
      processItem.env = null;
    }
    processItem.ports = portsMap.get(pid) ?? null;
    processItem.connections = connections;
    return processItem;
  } catch (err) {
    if (err instanceof HTTPException) throw err;
    throw new HTTPException(500, { message: `获取进程详情失败: ${String(err)}` });
  }
}

export function buildWindowsProcessDetailScript(pid: number): string {
  return `
$ErrorActionPreference = "Stop"
$total = (Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory
$p = Get-Process -Id ${pid}
$c = Get-CimInstance Win32_Process -Filter "ProcessId=${pid}"
$detail = [PSCustomObject]@{
  pid = $p.Id
  ppid = if ($c) { [int]$c.ParentProcessId } else { 0 }
  name = $p.Name
  cpu = if ($null -eq $p.CPU) { 0 } else { [Math]::Round($p.CPU, 2) }
  memory = $p.WorkingSet64
  threads = $p.Threads.Count
  startTime = if ($p.StartTime) { $p.StartTime.ToString("yyyy-MM-dd HH:mm:ss") } else { "" }
  command = if ($c -and $c.CommandLine) { $c.CommandLine } else { $p.Name }
  priorityClass = $p.PriorityClass.ToString()
}
[PSCustomObject]@{ totalMemory = [int64]$total; process = $detail } | ConvertTo-Json -Depth 4 -Compress
`.trim();
}

export function parseWindowsProcessDetailJson(
  output: string,
  pid: number,
  fallbackTotalMem = os.totalmem(),
): ProcessInfo {
  const parsed = JSON.parse(output.trim()) as unknown;
  let totalMem = fallbackTotalMem;
  let p: Record<string, unknown>;
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && 'process' in parsed) {
    const wrapper = parsed as { totalMemory?: unknown; process?: Record<string, unknown> };
    totalMem = Number(wrapper.totalMemory) || fallbackTotalMem;
    p = wrapper.process ?? {};
  } else {
    p = (parsed as Record<string, unknown>) ?? {};
  }
  const mem = Number(p.memory) || 0;
  const name = typeof p.name === 'string' ? p.name : '';
  const command = typeof p.command === 'string' ? p.command : name;
  const startTime = typeof p.startTime === 'string' && p.startTime ? p.startTime : null;
  const priorityClass = typeof p.priorityClass === 'string' && p.priorityClass ? p.priorityClass : 'Normal';
  return {
    pid,
    ppid: Number(p.ppid) || 0,
    user: '',
    name,
    status: 'running',
    cpu: Number(p.cpu) || 0,
    memoryPercent: totalMem > 0 ? Math.round((mem / totalMem) * 10000) / 100 : 0,
    memory: mem,
    startTime,
    command: command || name,
    threads: Number(p.threads) || 1,
    nice: null,
    priorityClass,
    ports: null,
    connections: null,
  };
}

async function getProcessDetailWindows(pid: number, executor: HostExecutor, cacheKey: string): Promise<ProcessInfo> {
  try {
    const { stdout } = await executor.exec(
      'powershell',
      ['-NoProfile', '-NonInteractive', '-Command', buildWindowsProcessDetailScript(pid)],
      { maxBuffer: 256 * 1024 },
    );
    const processItem = parseWindowsProcessDetailJson(stdout, pid);
    const [connections, portsMap] = await Promise.all([
      getConnectionsByPid(pid, 'win32', executor).catch(() => null),
      getPortsByPid(executor, 'win32', cacheKey).catch(() => new Map<number, string>()),
    ]);
    processItem.connections = connections;
    processItem.ports = portsMap.get(pid) ?? null;
    return processItem;
  } catch {
    throw new HTTPException(404, { message: `进程 ${pid} 不存在或无法访问` });
  }
}

export async function getProcessDetail(pid: number, hostId?: number | null): Promise<ProcessInfo> {
  const platform = await getRemoteHostPlatform(hostId);
  const executor = hostId != null ? await resolveExecutor(hostId) : localExecutor;
  const cacheKey = `${hostId ?? 'local'}:${platform}`;
  if (platform === 'win32') return getProcessDetailWindows(pid, executor, cacheKey);
  return getProcessDetailUnix(pid, platform, executor, cacheKey);
}

const VALID_PRIORITY_CLASSES = ['Idle', 'BelowNormal', 'Normal', 'AboveNormal', 'High', 'RealTime'];

export async function killProcess(pid: number, signal: string, hostId?: number | null): Promise<void> {
  const VALID_SIGNALS = ['SIGTERM', 'SIGKILL', 'SIGINT', 'SIGHUP'];
  if (!VALID_SIGNALS.includes(signal)) {
    throw new HTTPException(400, { message: `不支持的信号: ${signal}` });
  }
  const platform = await getRemoteHostPlatform(hostId);
  if (hostId != null) {
    const executor = await resolveExecutor(hostId);
    try {
      if (platform === 'win32') {
        await executor.exec('powershell', [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `Stop-Process -Id ${pid} -Force -ErrorAction Stop`,
        ]);
      } else {
        await executor.exec('kill', [`-${signal}`, String(pid)]);
      }
      return;
    } catch (err) {
      throw new HTTPException(400, {
        message: `结束远端进程 ${pid} 失败: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }
  if (platform === 'win32') {
    try {
      await execFileAsync('powershell', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Stop-Process -Id ${pid} -Force -ErrorAction Stop`,
      ]);
    } catch {
      throw new HTTPException(400, { message: `结束进程 ${pid} 失败，进程可能不存在或无权限` });
    }
    return;
  }
  try {
    process.kill(pid, signal as NodeJS.Signals);
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ESRCH') throw new HTTPException(404, { message: `进程 ${pid} 不存在` });
    if (code === 'EPERM') throw new HTTPException(403, { message: `无权限结束进程 ${pid}` });
    throw new HTTPException(500, {
      message: `结束进程 ${pid} 失败: ${err instanceof Error ? err.message : 'unknown error'}`,
    });
  }
}

export async function setProcessPriority(
  pid: number,
  input: SetProcessPriorityInput,
  hostId?: number | null,
): Promise<void> {
  const platform = await getRemoteHostPlatform(hostId);
  const executor = hostId != null ? await resolveExecutor(hostId) : undefined;
  if (platform === 'win32') {
    if (input.priorityClass === undefined) {
      throw new HTTPException(400, { message: 'Windows 下需要提供 priorityClass 参数' });
    }
    if (!VALID_PRIORITY_CLASSES.includes(input.priorityClass)) {
      throw new HTTPException(400, { message: `无效的优先级类: ${input.priorityClass}` });
    }
    const script = `$ErrorActionPreference="Stop"; (Get-Process -Id ${pid}).PriorityClass = "${input.priorityClass}"`;
    try {
      await execOnTarget(executor, 'powershell', ['-NoProfile', '-NonInteractive', '-Command', script]);
    } catch {
      throw new HTTPException(400, { message: `设置进程 ${pid} 优先级失败` });
    }
    return;
  }
  if (input.nice === undefined) {
    throw new HTTPException(400, { message: 'Linux/macOS 下需要提供 nice 参数（-20 到 19）' });
  }
  try {
    await execOnTarget(executor, 'renice', ['-n', String(input.nice), '-p', String(pid)]);
  } catch (err: unknown) {
    const stderr = (err as { stderr?: string })?.stderr ?? (err instanceof Error ? err.message : 'unknown error');
    if (stderr.includes('Operation not permitted') || stderr.includes('EPERM')) {
      throw new HTTPException(403, { message: `无权限调整进程 ${pid} 的 nice 值（降低 nice 值需要 root 权限）` });
    }
    if (hostId != null) {
      throw new HTTPException(400, { message: `调整远端进程 ${pid} 优先级失败: ${stderr}` });
    }
    throw new HTTPException(400, { message: `调整进程 ${pid} 优先级失败: ${stderr}` });
  }
}
