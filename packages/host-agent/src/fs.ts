import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';
import type { HostAgentFsRequest } from '@zenith/shared/host-agent';
import type { HostAgentConfig } from './config';
import { HostAgentRequestError } from './pty-sessions';

function normalizeForCompare(value: string): string {
  return process.platform === 'win32' ? value.toLowerCase() : value;
}

export function resolveFsPath(rawPath: string, allowedRoots: readonly string[]): string {
  const resolved = path.resolve(rawPath);
  if (allowedRoots.includes('*')) return resolved;
  const normalized = normalizeForCompare(resolved);
  const allowed = allowedRoots.some((root) => {
    const rootPath = normalizeForCompare(path.resolve(root));
    if (normalized === rootPath) return true;
    const prefix = rootPath.endsWith(path.sep) ? rootPath : rootPath + path.sep;
    return normalized.startsWith(prefix);
  });
  if (!allowed) throw new HostAgentRequestError('Path outside allowed filesystem roots', 403);
  return resolved;
}

function toFsError(error: unknown): HostAgentRequestError {
  if (error instanceof HostAgentRequestError) return error;
  const err = error as NodeJS.ErrnoException;
  return new HostAgentRequestError(
    err?.message ?? String(error),
    400,
    typeof err?.code === 'string' ? err.code : undefined,
  );
}

function serializeStat(stat: fs.Stats) {
  return {
    dev: stat.dev,
    ino: stat.ino,
    mode: stat.mode,
    nlink: stat.nlink,
    uid: stat.uid,
    gid: stat.gid,
    rdev: stat.rdev,
    size: stat.size,
    blksize: stat.blksize,
    blocks: stat.blocks,
    atimeMs: stat.atimeMs,
    mtimeMs: stat.mtimeMs,
    ctimeMs: stat.ctimeMs,
    birthtimeMs: stat.birthtimeMs,
    atime: stat.atime.toISOString(),
    mtime: stat.mtime.toISOString(),
    ctime: stat.ctime.toISOString(),
    birthtime: stat.birthtime.toISOString(),
    isFile: stat.isFile(),
    isDirectory: stat.isDirectory(),
    isSymbolicLink: stat.isSymbolicLink(),
    isFIFO: stat.isFIFO(),
    isSocket: stat.isSocket(),
    isCharacterDevice: stat.isCharacterDevice(),
    isBlockDevice: stat.isBlockDevice(),
  };
}

function serializeDirent(entry: fs.Dirent) {
  const type = entry.isFile()
    ? 'file'
    : entry.isDirectory()
      ? 'dir'
      : entry.isSymbolicLink()
        ? 'symlink'
        : entry.isFIFO()
          ? 'fifo'
          : entry.isSocket()
            ? 'socket'
            : entry.isBlockDevice()
              ? 'block'
              : entry.isCharacterDevice()
                ? 'char'
                : 'other';
  return { name: entry.name, type };
}

async function assertRealPathWithinRoots(resolved: string, allowedRoots: readonly string[]): Promise<void> {
  if (allowedRoots.includes('*')) return;
  let current = resolved;
  for (;;) {
    try {
      await fsp.lstat(current);
      break;
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return;
      current = parent;
    }
  }
  let real: string;
  try {
    real = await fsp.realpath(current);
  } catch {
    return;
  }
  const normalized = normalizeForCompare(real);
  const allowed = allowedRoots.some((root) => {
    const rootPath = normalizeForCompare(path.resolve(root));
    return (
      normalized === rootPath || normalized.startsWith(rootPath.endsWith(path.sep) ? rootPath : rootPath + path.sep)
    );
  });
  if (!allowed) throw new HostAgentRequestError('Resolved path escapes allowed filesystem roots', 403);
}

export async function handleFsOp(request: HostAgentFsRequest, config: HostAgentConfig): Promise<unknown> {
  const resolved = resolveFsPath(request.path, config.allowedFsRoots);
  await assertRealPathWithinRoots(resolved, config.allowedFsRoots);
  const options = request.options ?? {};
  const resolveSecond = async () => {
    if (!request.path2) throw new HostAgentRequestError('Missing second path', 400);
    const second = resolveFsPath(request.path2, config.allowedFsRoots);
    await assertRealPathWithinRoots(second, config.allowedFsRoots);
    return second;
  };
  try {
    switch (request.op) {
      case 'stat':
        return { stat: serializeStat(await fsp.stat(resolved)) };
      case 'lstat':
        return { stat: serializeStat(await fsp.lstat(resolved)) };
      case 'readdir': {
        if (options.withFileTypes) {
          const entries = await fsp.readdir(resolved, { withFileTypes: true });
          return { entries: entries.map(serializeDirent) };
        }
        return { entries: await fsp.readdir(resolved) };
      }
      case 'readFile':
        return { dataBase64: (await fsp.readFile(resolved)).toString('base64') };
      case 'writeFile': {
        const data = Buffer.from(request.dataBase64 ?? '', 'base64');
        await fsp.writeFile(resolved, data, {
          ...(typeof options.flag === 'string' ? { flag: options.flag } : {}),
          ...(typeof options.mode === 'number' ? { mode: options.mode } : {}),
        });
        return { ok: true };
      }
      case 'appendFile': {
        const data = Buffer.from(request.dataBase64 ?? '', 'base64');
        await fsp.appendFile(resolved, data, {
          ...(typeof options.mode === 'number' ? { mode: options.mode } : {}),
        });
        return { ok: true };
      }
      case 'mkdir':
        await fsp.mkdir(resolved, { recursive: Boolean(options.recursive) });
        return { ok: true };
      case 'rm':
        await fsp.rm(resolved, { recursive: Boolean(options.recursive), force: Boolean(options.force) });
        return { ok: true };
      case 'rename':
        await fsp.rename(resolved, await resolveSecond());
        return { ok: true };
      case 'cp':
        await fsp.cp(resolved, await resolveSecond(), {
          recursive: Boolean(options.recursive),
          ...(typeof options.force === 'boolean' ? { force: options.force } : {}),
          ...(typeof options.errorOnExist === 'boolean' ? { errorOnExist: options.errorOnExist } : {}),
        });
        return { ok: true };
      case 'unlink':
        await fsp.unlink(resolved);
        return { ok: true };
      case 'chmod':
        await fsp.chmod(resolved, Number(options.mode ?? 0));
        return { ok: true };
      case 'access':
        await fsp.access(resolved);
        return { ok: true };
      case 'symlink': {
        if (!request.target) throw new HostAgentRequestError('Missing symlink target', 400);
        await fsp.symlink(request.target, resolved);
        return { ok: true };
      }
      case 'realpath':
        return { path: await fsp.realpath(resolved) };
      case 'readlink':
        return { path: await fsp.readlink(resolved) };
      default:
        throw new HostAgentRequestError(`Unsupported fs op: ${String(request.op)}`, 400);
    }
  } catch (error) {
    throw toFsError(error);
  }
}

export async function streamFsDownload(
  rawPath: string,
  rawStart: string | undefined,
  rawEnd: string | undefined,
  res: ServerResponse,
  config: HostAgentConfig,
): Promise<void> {
  const resolved = resolveFsPath(rawPath, config.allowedFsRoots);
  await assertRealPathWithinRoots(resolved, config.allowedFsRoots);
  let stat: fs.Stats;
  try {
    stat = await fsp.stat(resolved);
  } catch (error) {
    throw toFsError(error);
  }
  if (!stat.isFile()) throw new HostAgentRequestError('Target is not a file', 400);
  const start = rawStart !== undefined && rawStart !== '' ? Number(rawStart) : undefined;
  const end = rawEnd !== undefined && rawEnd !== '' ? Number(rawEnd) : undefined;
  const streamOptions: { start?: number; end?: number } = {};
  if (start !== undefined && Number.isFinite(start) && start >= 0) streamOptions.start = start;
  if (end !== undefined && Number.isFinite(end) && end >= 0) streamOptions.end = end;
  res.statusCode = 200;
  res.setHeader('content-type', 'application/octet-stream');
  res.setHeader('cache-control', 'no-store');
  const stream = fs.createReadStream(resolved, streamOptions);
  await new Promise<void>((resolve, reject) => {
    stream.on('error', reject);
    res.on('close', () => resolve());
    res.on('finish', () => resolve());
    stream.on('error', () => reject());
    stream.pipe(res);
    res.on('error', () => reject());
  }).catch((error) => {
    if (!res.headersSent) throw toFsError(error);
    res.destroy(error instanceof Error ? error : new Error(String(error)));
  });
}

export async function streamFsUpload(
  req: NodeJS.ReadableStream,
  rawPath: string,
  query: { flag?: string; mode?: string },
  res: ServerResponse,
  config: HostAgentConfig,
): Promise<void> {
  const resolved = resolveFsPath(rawPath, config.allowedFsRoots);
  await assertRealPathWithinRoots(resolved, config.allowedFsRoots);
  const flag = query.flag?.trim() || 'w';
  const mode = query.mode ? Number(query.mode) : undefined;
  const writeStream = fs.createWriteStream(resolved, {
    flags: flag,
    ...(mode !== undefined && Number.isFinite(mode) ? { mode } : {}),
  });
  try {
    await pipeline(req, writeStream);
  } catch (error) {
    if (!res.headersSent) throw toFsError(error);
    res.destroy(error instanceof Error ? error : new Error(String(error)));
    return;
  }
  const body = JSON.stringify({ ok: true });
  res.statusCode = 200;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('content-length', Buffer.byteLength(body));
  res.end(body);
}
