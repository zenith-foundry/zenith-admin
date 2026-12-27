import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import * as dns from 'node:dns/promises';
import * as os from 'node:os';
import type {
  HostAgentDnsResult,
  HostAgentHttpProbeResult,
  HostAgentNetworkInterface,
  HostAgentNetRequest,
  HostAgentNetResult,
  HostAgentPortCheckResult,
  HostAgentReverseDnsResult,
} from '@zenith/shared/host-agent';
import { HostAgentRequestError } from './pty-sessions';

function checkPort(host: string, port: number, timeoutMs = 5000): Promise<HostAgentPortCheckResult> {
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = new net.Socket();
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => {
      const latencyMs = Date.now() - start;
      socket.destroy();
      resolve({ open: true, latencyMs });
    });
    socket.once('timeout', () => {
      socket.destroy();
      resolve({ open: false, latencyMs: timeoutMs });
    });
    socket.once('error', () => {
      resolve({ open: false, latencyMs: Date.now() - start });
    });
    socket.connect(port, host);
  });
}

async function resolveDns(host: string, type: string): Promise<HostAgentDnsResult> {
  try {
    let records: string[];
    switch (type) {
      case 'A':
        records = await dns.resolve4(host);
        break;
      case 'AAAA':
        records = await dns.resolve6(host);
        break;
      case 'MX':
        records = (await dns.resolveMx(host)).map((record) => `${record.priority} ${record.exchange}`);
        break;
      case 'TXT':
        records = (await dns.resolveTxt(host)).map((record) => record.join(''));
        break;
      case 'NS':
        records = await dns.resolveNs(host);
        break;
      case 'CNAME':
        records = await dns.resolveCname(host);
        break;
      case 'SOA': {
        const soa = await dns.resolveSoa(host);
        records = [
          `nsname=${soa.nsname} hostmaster=${soa.hostmaster} serial=${soa.serial} refresh=${soa.refresh} retry=${soa.retry} expire=${soa.expire} minttl=${soa.minttl}`,
        ];
        break;
      }
      default:
        throw new HostAgentRequestError(`Unsupported DNS record type: ${type}`, 400);
    }
    return { type, records };
  } catch (error) {
    if (error instanceof HostAgentRequestError) throw error;
    const code = (error as { code?: string }).code;
    return { type, records: [code ? `查询失败: ${code}` : '查询失败'] };
  }
}

async function reverseDns(ip: string): Promise<HostAgentReverseDnsResult> {
  if (!net.isIP(ip)) throw new HostAgentRequestError('Invalid IP address', 400);
  try {
    return { hostnames: await dns.reverse(ip) };
  } catch (error) {
    const code = (error as { code?: string }).code;
    return { hostnames: code ? [`查询失败: ${code}`] : [] };
  }
}

function httpProbe(url: string): Promise<HostAgentHttpProbeResult> {
  return new Promise((resolve) => {
    const start = Date.now();
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch (error) {
      resolve({
        ok: false,
        status: 0,
        statusText: '',
        latencyMs: 0,
        server: null,
        contentType: null,
        contentLength: null,
        redirectLocation: null,
        error: error instanceof Error ? error.message : String(error),
      });
      return;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      resolve({
        ok: false,
        status: 0,
        statusText: '',
        latencyMs: 0,
        server: null,
        contentType: null,
        contentLength: null,
        redirectLocation: null,
        error: `Unsupported protocol: ${parsed.protocol}`,
      });
      return;
    }
    const client = parsed.protocol === 'https:' ? https : http;
    const req = client.request(
      parsed,
      { method: 'GET', timeout: 10_000, headers: { 'user-agent': 'zenith-host-agent' } },
      (res) => {
        const latencyMs = Date.now() - start;
        const header = (name: string): string | null => {
          const value = res.headers[name];
          if (Array.isArray(value)) return value.join(', ');
          return value ?? null;
        };
        const status = res.statusCode ?? 0;
        res.resume();
        resolve({
          ok: status >= 200 && status < 400,
          status,
          statusText: res.statusMessage ?? '',
          latencyMs,
          server: header('server'),
          contentType: header('content-type'),
          contentLength: header('content-length'),
          redirectLocation: header('location'),
          error: null,
        });
      },
    );
    req.on('timeout', () => {
      req.destroy(new Error('Request timed out'));
    });
    req.on('error', (error) => {
      resolve({
        ok: false,
        status: 0,
        statusText: '',
        latencyMs: Date.now() - start,
        server: null,
        contentType: null,
        contentLength: null,
        redirectLocation: null,
        error: error.message,
      });
    });
    req.end();
  });
}

function getInterfaces(): HostAgentNetworkInterface[] {
  const result: HostAgentNetworkInterface[] = [];
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const address of interfaces[name] ?? []) {
      result.push({
        name,
        address: address.address,
        netmask: address.netmask,
        family: String(address.family).startsWith('IP') ? String(address.family) : `IPv${address.family}`,
        mac: address.mac,
        internal: address.internal,
        cidr: address.cidr ?? null,
      });
    }
  }
  return result;
}

export async function handleNetOp(request: HostAgentNetRequest): Promise<HostAgentNetResult> {
  switch (request.op) {
    case 'portCheck': {
      if (!request.host || request.port === undefined) {
        throw new HostAgentRequestError('host and port are required', 400);
      }
      return checkPort(request.host, request.port);
    }
    case 'dns': {
      if (!request.host) throw new HostAgentRequestError('host is required', 400);
      return resolveDns(request.host, request.type ?? 'A');
    }
    case 'reverse': {
      if (!request.host) throw new HostAgentRequestError('host is required', 400);
      return reverseDns(request.host);
    }
    case 'httpProbe': {
      if (!request.url) throw new HostAgentRequestError('url is required', 400);
      return httpProbe(request.url);
    }
    case 'interfaces':
      return getInterfaces();
    default:
      throw new HostAgentRequestError('Unsupported network operation', 400);
  }
}
