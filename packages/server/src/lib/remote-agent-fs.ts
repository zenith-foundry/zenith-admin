import type { Dirent, Stats } from 'node:fs';
import type { Readable, Writable } from 'node:stream';
import {
  createHostAgentReadStream,
  createHostAgentWriteStream,
  hostAgentFsCall,
  type HostAgentConnection,
} from './host-agent-client';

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
}

interface RawDirent {
  name: string;
  type: 'file' | 'dir' | 'symlink' | 'fifo' | 'socket' | 'block' | 'char' | 'other';
}

export function reviveRawStat(raw: RawStat): Stats {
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
    isFIFO: () => false,
    isSocket: () => false,
    isCharacterDevice: () => false,
    isBlockDevice: () => false,
  } as Stats;
}

function reviveRawDirent(raw: RawDirent): Dirent {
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

/** 面向指定远程 Host Agent 连接的文件系统客户端（与本地 hostFs 同形，固定走远程 Agent）。 */
export function createRemoteHostFs(connection: HostAgentConnection) {
  return {
    async stat(path: string): Promise<Stats> {
      const result = await hostAgentFsCall<{ stat: RawStat }>({ op: 'stat', path }, connection);
      return reviveRawStat(result.stat);
    },
    async lstat(path: string): Promise<Stats> {
      const result = await hostAgentFsCall<{ stat: RawStat }>({ op: 'lstat', path }, connection);
      return reviveRawStat(result.stat);
    },
    async readdir(path: string, options?: { withFileTypes?: boolean }): Promise<string[] | Dirent[]> {
      const withFileTypes = Boolean(options?.withFileTypes);
      const result = await hostAgentFsCall<{ entries: string[] | RawDirent[] }>(
        { op: 'readdir', path, options: withFileTypes ? { withFileTypes: true } : {} },
        connection,
      );
      return withFileTypes ? (result.entries as RawDirent[]).map(reviveRawDirent) : (result.entries as string[]);
    },
    async readFile(path: string): Promise<Buffer> {
      const result = await hostAgentFsCall<{ dataBase64: string }>({ op: 'readFile', path }, connection);
      return Buffer.from(result.dataBase64, 'base64');
    },
    async writeFile(path: string, data: Buffer | string, options?: { flag?: string; mode?: number }): Promise<void> {
      await hostAgentFsCall(
        {
          op: 'writeFile',
          path,
          dataBase64: Buffer.isBuffer(data) ? data.toString('base64') : Buffer.from(data, 'utf8').toString('base64'),
          options: {
            ...(options?.flag ? { flag: options.flag } : {}),
            ...(options?.mode !== undefined ? { mode: options.mode } : {}),
          },
        },
        connection,
      );
    },
    async mkdir(path: string, options?: { recursive?: boolean }): Promise<void> {
      await hostAgentFsCall({ op: 'mkdir', path, options: { recursive: Boolean(options?.recursive) } }, connection);
    },
    async rm(path: string, options?: { recursive?: boolean; force?: boolean }): Promise<void> {
      await hostAgentFsCall(
        { op: 'rm', path, options: { recursive: Boolean(options?.recursive), force: Boolean(options?.force) } },
        connection,
      );
    },
    async rename(from: string, to: string): Promise<void> {
      await hostAgentFsCall({ op: 'rename', path: from, path2: to }, connection);
    },
    async unlink(path: string): Promise<void> {
      await hostAgentFsCall({ op: 'unlink', path }, connection);
    },
    async chmod(path: string, mode: number): Promise<void> {
      await hostAgentFsCall({ op: 'chmod', path, options: { mode } }, connection);
    },
    async realpath(path: string): Promise<string> {
      const result = await hostAgentFsCall<{ path: string }>({ op: 'realpath', path }, connection);
      return result.path;
    },
    createReadStream(path: string, options?: { start?: number; end?: number }): Readable {
      return createHostAgentReadStream(path, options ?? {}, connection);
    },
    createWriteStream(path: string, options?: { flags?: string; mode?: number }): Writable {
      return createHostAgentWriteStream(path, options ?? {}, connection);
    },
  };
}

export type RemoteHostFs = ReturnType<typeof createRemoteHostFs>;
