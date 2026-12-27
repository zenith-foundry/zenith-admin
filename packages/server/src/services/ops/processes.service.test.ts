import { describe, expect, it } from 'vitest';
import {
  buildWindowsProcessDetailScript,
  buildWindowsProcessListScript,
  parseUnixProcessList,
  parseWindowsConnectionsJson,
  parseWindowsProcessDetailJson,
  parseWindowsProcessList,
} from './processes.service';

describe('parseUnixProcessList', () => {
  it('解析 Linux ps 固定字段输出', () => {
    const rows = parseUnixProcessList(
      ['1 0 root S 0.1 0.2 2048 1 0 init', '42 1 app R 12.5 3.4 40960 8 5 node worker'].join('\n'),
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      pid: 1,
      ppid: 0,
      user: 'root',
      name: 'init',
      status: 'sleeping',
      memory: 2 * 1024 * 1024,
      threads: 1,
      nice: 0,
    });
    expect(rows[1]).toMatchObject({
      pid: 42,
      ppid: 1,
      user: 'app',
      name: 'node worker',
      status: 'running',
      cpu: 12.5,
      memoryPercent: 3.4,
      memory: 40 * 1024 * 1024,
      threads: 8,
      nice: 5,
    });
  });

  it('忽略格式不完整和无效 PID 行', () => {
    expect(parseUnixProcessList('header\n0 0 root S 0 0 0 1 0 bad\n')).toEqual([]);
  });
});

describe('Windows 远程进程/端口解析', () => {
  it('解析 PowerShell 进程列表包装对象并计算内存占比', () => {
    const rows = parseWindowsProcessList(
      JSON.stringify({
        totalMemory: 1000,
        processes: [
          {
            pid: 4100,
            ppid: 4000,
            name: 'node.exe',
            cpu: 12.5,
            memory: 250,
            threads: 9,
            startTime: '2026-12-27 10:00:00',
            command: '"C:\\Program Files\\nodejs\\node.exe" server.js',
            priorityClass: 'High',
          },
        ],
      }),
      9999,
    );
    expect(rows).toEqual([
      expect.objectContaining({
        pid: 4100,
        ppid: 4000,
        name: 'node.exe',
        cpu: 12.5,
        memory: 250,
        memoryPercent: 25,
        threads: 9,
        priorityClass: 'High',
        command: '"C:\\Program Files\\nodejs\\node.exe" server.js',
      }),
    ]);
  });

  it('兼容旧版无包装数组输出并忽略无效 PID', () => {
    const rows = parseWindowsProcessList(
      JSON.stringify([
        { pid: 12, name: 'svc', memory: 50, threads: 2 },
        { pid: 0, name: 'bad' },
      ]),
      100,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ pid: 12, ppid: 0, memoryPercent: 50, priorityClass: 'Normal' });
  });

  it('解析单进程详情包装对象', () => {
    const row = parseWindowsProcessDetailJson(
      JSON.stringify({
        totalMemory: 2000,
        process: {
          pid: 77,
          ppid: 4,
          name: 'svchost.exe',
          cpu: 1.25,
          memory: 500,
          threads: 3,
          startTime: '2026-12-27 11:00:00',
          command: 'svchost.exe -k netsvcs',
          priorityClass: 'AboveNormal',
        },
      }),
      77,
    );
    expect(row).toMatchObject({
      pid: 77,
      ppid: 4,
      name: 'svchost.exe',
      memory: 500,
      memoryPercent: 25,
      threads: 3,
      priorityClass: 'AboveNormal',
      command: 'svchost.exe -k netsvcs',
    });
  });

  it('解析 Windows 连接 JSON（兼容状态枚举数字）', () => {
    const rows = parseWindowsConnectionsJson(
      JSON.stringify([
        { LocalAddress: '0.0.0.0', LocalPort: 3389, RemoteAddress: '::', RemotePort: 0, State: 'Listen' },
        { LocalAddress: '127.0.0.1', LocalPort: 5000, RemoteAddress: '127.0.0.1', RemotePort: 6000, State: 2 },
      ]),
    );
    expect(rows).toEqual([
      { localAddr: '0.0.0.0', localPort: 3389, remoteAddr: '::', remotePort: 0, state: 'Listen', protocol: 'tcp' },
      {
        localAddr: '127.0.0.1',
        localPort: 5000,
        remoteAddr: '127.0.0.1',
        remotePort: 6000,
        state: '2',
        protocol: 'tcp',
      },
    ]);
  });

  it('Windows 脚本使用 CIM 获取父进程与命令行', () => {
    const listScript = buildWindowsProcessListScript();
    expect(listScript).toContain('Win32_ComputerSystem');
    expect(listScript).toContain('Win32_Process');
    expect(listScript).toContain('ParentProcessId');
    expect(listScript).toContain('CommandLine');
    const detailScript = buildWindowsProcessDetailScript(4321);
    expect(detailScript).toContain('Get-Process -Id 4321');
    expect(detailScript).toContain('Win32_Process -Filter "ProcessId=4321"');
  });
});
