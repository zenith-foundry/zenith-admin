import { describe, expect, it } from 'vitest';
import { parseNetstatWindowsOutput, parseSsOutput } from './ports.service';

describe('parseSsOutput', () => {
  it('解析现代 ss -tulnp 输出的协议、地址、端口与进程', () => {
    const rows = parseSsOutput(
      [
        'Netid State  Recv-Q Send-Q Local Address:Port Peer Address:PortProcess',
        'tcp   LISTEN 0      128          0.0.0.0:22        0.0.0.0:*    users:(("sshd",pid=1,fd=6))',
        'udp   UNCONN 0      0          127.0.0.1:53        0.0.0.0:*    users:(("dnsmasq",pid=42,fd=5))',
      ].join('\n'),
    );
    expect(rows).toEqual([
      {
        protocol: 'tcp',
        localAddress: '0.0.0.0',
        localPort: 22,
        state: 'LISTEN',
        pid: 1,
        processName: 'sshd',
        serviceName: null,
      },
      {
        protocol: 'udp',
        localAddress: '127.0.0.1',
        localPort: 53,
        state: 'UNCONN',
        pid: 42,
        processName: 'dnsmasq',
        serviceName: null,
      },
    ]);
  });
});

describe('parseNetstatWindowsOutput', () => {
  it('解析 Windows TCP LISTENING 与 UDP 端点', () => {
    const rows = parseNetstatWindowsOutput(
      [
        '',
        'Active Connections',
        '',
        '  Proto  Local Address          Foreign Address        State           PID',
        '  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       880',
        '  TCP    [::]:443               [::]:0                 LISTENING       4',
        '  TCP    127.0.0.1:5000         127.0.0.1:6000         ESTABLISHED     12',
        '  UDP    0.0.0.0:5353           *:*                                    900',
      ].join('\r\n'),
    );
    expect(rows).toEqual([
      {
        protocol: 'tcp',
        localAddress: '0.0.0.0',
        localPort: 135,
        state: 'LISTEN',
        pid: 880,
        processName: null,
        serviceName: null,
      },
      {
        protocol: 'tcp',
        localAddress: '[::]',
        localPort: 443,
        state: 'LISTEN',
        pid: 4,
        processName: null,
        serviceName: null,
      },
      {
        protocol: 'udp',
        localAddress: '0.0.0.0',
        localPort: 5353,
        state: 'UNCONN',
        pid: 900,
        processName: null,
        serviceName: null,
      },
    ]);
  });
});
