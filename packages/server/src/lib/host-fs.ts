import * as nodeFs from 'node:fs';
import type { Dirent, Stats } from 'node:fs';
import type { Readable, Writable } from 'node:stream';
import { HTTPException } from 'hono/http-exception';
import {
  createHostAgentReadStream,
  createHostAgentWriteStream,
  hostAgentFsCall,
  isHostAgentEnabled,
  type HostAgentConnection,
} from './host-agent-client';

const localFs = nodeFs.promises;

interface RawStat {
  dev: number;
  ino: number;
  mode: number;
  nlink: number;
  uid: number;
  gid: number;
  rdev: number;
  size: number;
  blksize: number;
  blocks: number;
  atimeMs: number;
  mtimeMs: number;
  ctimeMs: number;
  birthtimeMs: number;
  atime: string;
  mtime: string;
  ctime: string;
  birthtime: string;
  isFile: boolean;
  isDirectory: boolean;
  isSymbolicLink: boolean;
  isFIFO: boolean;
  isSocket: boolean;
  isCharacterDevice: boolean;
  isBlockDevice: boolean;
}

interface RawDirent {
  name: string;
  type: 'file' | 'dir' | 'symlink' | 'fifo' | 'socket' | 'block' | 'char' | 'other';
}

function reviveStat(raw: RawStat): Stats {
  return {
    dev: raw.dev,
    ino: raw.ino,
    mode: raw.mode,
    nlink: raw.nlink,
    uid: raw.uid,
    gid: raw.gid,
    rdev: raw.rdev,
    size: raw.size,
    blksize: raw.blksize,
    blocks: raw.blocks,
    atimeMs: raw.atimeMs,
    mtimeMs: raw.mtimeMs,
    ctimeMs: raw.ctimeMs,
    birthtimeMs: raw.birthtimeMs,
    atime: new Date(raw.atime),
    mtime: new Date(raw.mtime),
    ctime: new Date(raw.ctime),
    birthtime: new Date(raw.birthtime),
    isFile: () => raw.isFile,
    isDirectory: () => raw.isDirectory,
    isSymbolicLink: () => raw.isSymbolicLink,
    isFIFO: () => raw.isFIFO,
    isSocket: () => raw.isSocket,
    isCharacterDevice: () => raw.isCharacterDevice,
    isBlockDevice: () => raw.isBlockDevice,
  } as Stats;
}

function reviveDirent(raw: RawDirent): Dirent {
  const is = (type: RawDirent['type']) => () => raw.type === type;
  return {
    name: raw.name,
    isFile: is('file'),
    isDirectory: is('dir'),
    isSymbolicLink: is('symlink'),
    isFIFO: is('fifo'),
    isSocket: is('socket'),
    isBlockDevice: is('block'),
    isCharacterDevice: is('char'),
  } as Dirent;
}

function normalizeEncoding(value: unknown): BufferEncoding | undefined {
  if (typeof value === 'string') return value as BufferEncoding;
  if (typeof value === 'object' && value !== null && 'encoding' in value) {
    const encoding = (value as { encoding?: unknown }).encoding;
    if (typeof encoding === 'string' && encoding !== 'buffer') return encoding as BufferEncoding;
  }
  return undefined;
}

function toBuffer(data: unknown, encoding?: unknown): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof Uint8Array) return Buffer.from(data);
  if (typeof data === 'string') {
    const enc =
      typeof encoding === 'string'
        ? (encoding as BufferEncoding)
        : typeof encoding === 'object' && encoding !== null && 'encoding' in encoding
          ? ((encoding as { encoding?: BufferEncoding }).encoding ?? 'utf8')
          : 'utf8';
    return Buffer.from(data, enc === ('buffer' as unknown as BufferEncoding) ? 'utf8' : enc);
  }
  throw new TypeError('Unsupported file data type');
}

function toBase64(data: unknown, options?: unknown): string {
  return toBuffer(data, options).toString('base64');
}

function optionsRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

async function agentStat(path: string, op: 'stat' | 'lstat'): Promise<Stats> {
  const result = await hostAgentFsCall<{ stat: RawStat }>({ op, path });
  return reviveStat(result.stat);
}

async function agentReaddir(path: string, options?: unknown): Promise<string[] | Dirent[]> {
  const withFileTypes =
    typeof options === 'object' && options !== null && Boolean((options as { withFileTypes?: unknown }).withFileTypes);
  const result = await hostAgentFsCall<{ entries: string[] | RawDirent[] }>({
    op: 'readdir',
    path,
    options: withFileTypes ? { withFileTypes: true } : {},
  });
  return withFileTypes ? (result.entries as RawDirent[]).map(reviveDirent) : (result.entries as string[]);
}

async function agentReadFile(path: string, options?: unknown): Promise<Buffer | string> {
  const result = await hostAgentFsCall<{ dataBase64: string }>({ op: 'readFile', path });
  const buffer = Buffer.from(result.dataBase64, 'base64');
  const encoding = normalizeEncoding(options);
  return encoding ? buffer.toString(encoding) : buffer;
}

async function agentWriteFile(
  path: string,
  data: unknown,
  options?: unknown,
  op: 'writeFile' | 'appendFile' = 'writeFile',
): Promise<void> {
  const opts = optionsRecord(options);
  await hostAgentFsCall({
    op,
    path,
    dataBase64: toBase64(data, options),
    options: {
      ...(typeof opts.flag === 'string' ? { flag: opts.flag } : {}),
      ...(typeof opts.mode === 'number' ? { mode: opts.mode } : {}),
      ...(typeof options === 'number' ? { mode: options } : {}),
    },
  });
}

function isAgent(connection?: HostAgentConnection): boolean {
  return connection !== undefined || isHostAgentEnabled();
}

/**
 * 宿主文件系统门面：Agent 模式下全部转成 Host Agent RPC；本地模式直接使用 node:fs。
 * 对象形态尽量匹配 node:fs/promises，便于运维 Service 在不改业务逻辑的前提下切换执行面。
 */
export const hostFs = {
  stat(path: string, options?: unknown): Promise<Stats> {
    if (isAgent()) return agentStat(path, 'stat');
    return localFs.stat(path, options as never) as Promise<Stats>;
  },
  lstat(path: string, options?: unknown): Promise<Stats> {
    if (isAgent()) return agentStat(path, 'lstat');
    return localFs.lstat(path, options as never) as Promise<Stats>;
  },
  readdir(path: string, options?: unknown): Promise<string[] | Dirent[]> {
    if (isAgent()) return agentReaddir(path, options);
    return localFs.readdir(path, options as never) as Promise<string[] | Dirent[]>;
  },
  readFile(path: string, options?: unknown): Promise<Buffer | string> {
    if (isAgent()) return agentReadFile(path, options);
    return localFs.readFile(path, options as never) as Promise<Buffer | string>;
  },
  writeFile(path: string, data: unknown, options?: unknown): Promise<void> {
    if (isAgent()) return agentWriteFile(path, data, options);
    return localFs.writeFile(path, data as never, options as never);
  },
  appendFile(path: string, data: unknown, options?: unknown): Promise<void> {
    if (isAgent()) return agentWriteFile(path, data, options, 'appendFile');
    return localFs.appendFile(path, data as never, options as never);
  },
  mkdir(path: string, options?: unknown): Promise<string | undefined> {
    if (isAgent()) {
      return hostAgentFsCall<{ ok: true }>({
        op: 'mkdir',
        path,
        options: { recursive: Boolean(optionsRecord(options).recursive) },
      }).then(() => undefined);
    }
    return localFs.mkdir(path, options as never) as Promise<string | undefined>;
  },
  rm(path: string, options?: unknown): Promise<void> {
    if (isAgent()) {
      const opts = optionsRecord(options);
      return hostAgentFsCall<{ ok: true }>({
        op: 'rm',
        path,
        options: { recursive: Boolean(opts.recursive), force: Boolean(opts.force) },
      }).then(() => undefined);
    }
    return localFs.rm(path, options as never);
  },
  rename(oldPath: string, newPath: string): Promise<void> {
    if (isAgent())
      return hostAgentFsCall<{ ok: true }>({ op: 'rename', path: oldPath, path2: newPath }).then(() => undefined);
    return localFs.rename(oldPath, newPath);
  },
  cp(src: string, dest: string, options?: unknown): Promise<void> {
    if (isAgent()) {
      const opts = optionsRecord(options);
      return hostAgentFsCall<{ ok: true }>({
        op: 'cp',
        path: src,
        path2: dest,
        options: {
          recursive: Boolean(opts.recursive),
          ...(typeof opts.force === 'boolean' ? { force: opts.force } : {}),
          ...(typeof opts.errorOnExist === 'boolean' ? { errorOnExist: opts.errorOnExist } : {}),
        },
      }).then(() => undefined);
    }
    return localFs.cp(src, dest, options as never);
  },
  unlink(path: string): Promise<void> {
    if (isAgent()) return hostAgentFsCall<{ ok: true }>({ op: 'unlink', path }).then(() => undefined);
    return localFs.unlink(path);
  },
  chmod(path: string, mode: number | string): Promise<void> {
    if (isAgent()) {
      return hostAgentFsCall<{ ok: true }>({ op: 'chmod', path, options: { mode: Number(mode) } }).then(
        () => undefined,
      );
    }
    return localFs.chmod(path, mode);
  },
  access(path: string, mode?: number): Promise<void> {
    if (isAgent()) return hostAgentFsCall<{ ok: true }>({ op: 'access', path }).then(() => undefined);
    return localFs.access(path, mode);
  },
  symlink(target: string, path: string): Promise<void> {
    if (isAgent()) return hostAgentFsCall<{ ok: true }>({ op: 'symlink', path, target }).then(() => undefined);
    return localFs.symlink(target, path);
  },
  realpath(path: string): Promise<string> {
    if (isAgent()) return hostAgentFsCall<{ path: string }>({ op: 'realpath', path }).then((result) => result.path);
    return localFs.realpath(path);
  },
  readlink(path: string): Promise<string> {
    if (isAgent()) return hostAgentFsCall<{ path: string }>({ op: 'readlink', path }).then((result) => result.path);
    return localFs.readlink(path);
  },
  open(path: string, flags: string | number, mode?: number): Promise<unknown> {
    if (isAgent()) {
      if (flags !== 'r' && flags !== nodeFs.constants.O_RDONLY) {
        return Promise.reject(
          new HTTPException(400, { message: 'Host Agent 文件写句柄请使用 writeFile / createHostWriteStream' }),
        );
      }
      return Promise.resolve({
        createReadStream: (options?: { start?: number; end?: number; autoClose?: boolean }) =>
          createHostAgentReadStream(path, options),
        close: () => Promise.resolve(),
      });
    }
    return localFs.open(path, flags, mode);
  },
} as unknown as typeof localFs;

/** 宿主文件读取流：Agent 模式通过 HTTP 流式转发，本地模式直读磁盘 */
export function createHostReadStream(
  path: string,
  options?: { start?: number; end?: number; encoding?: BufferEncoding; highWaterMark?: number },
): Readable {
  if (isAgent()) {
    return createHostAgentReadStream(path, {
      ...(options?.start !== undefined ? { start: options.start } : {}),
      ...(options?.end !== undefined ? { end: options.end } : {}),
    });
  }
  return nodeFs.createReadStream(path, options as never);
}

/** 宿主文件写入流：Agent 模式流式上传并在 Agent 确认落盘后完成，本地模式直写磁盘 */
export function createHostWriteStream(
  path: string,
  options?: { flags?: string; mode?: number; encoding?: BufferEncoding },
): Writable {
  if (isAgent()) {
    return createHostAgentWriteStream(path, {
      ...(options?.flags !== undefined ? { flags: options.flags } : {}),
      ...(options?.mode !== undefined ? { mode: options.mode } : {}),
    });
  }
  return nodeFs.createWriteStream(path, options as never);
}

/** 读取文件二进制内容（用于需要 Buffer 的本地逻辑；Agent 模式同样走 RPC） */
export async function readHostFileBuffer(path: string): Promise<Buffer> {
  const data = await hostFs.readFile(path);
  return typeof data === 'string' ? Buffer.from(data) : data;
}
