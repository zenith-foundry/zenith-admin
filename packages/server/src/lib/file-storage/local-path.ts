import { promises as fs } from 'node:fs';
import path from 'node:path';
import { HTTPException } from 'hono/http-exception';
import type { FileStorageConfigRow } from '../../db/schema';
import { resolveLocalRoot } from './clients';

export interface StoragePathSegmentOptions {
  allowEmpty?: boolean;
  label?: string;
}

/**
 * 校验并拆分对象存储路径/Key。
 * 拒绝反斜杠、NUL/控制字符、`.`/`..` 段与盘符段，避免 Windows 路径分隔符绕过或绝对路径注入。
 */
function hasControlChars(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

export function parseStoragePathSegments(value: string, options: StoragePathSegmentOptions = {}): string[] {
  const label = options.label ?? '对象路径';
  if (value.includes('\\')) throw new HTTPException(400, { message: `${label}不合法` });
  if (hasControlChars(value)) throw new HTTPException(400, { message: `${label}不合法` });
  const trimmed = value.replace(/^\/+|\/+$/g, '');
  if (!trimmed) {
    if (options.allowEmpty) return [];
    throw new HTTPException(400, { message: `${label}不合法` });
  }
  const segments = trimmed.split('/').filter(Boolean);
  if (
    segments.length === 0 ||
    segments.some((segment) => segment === '.' || segment === '..' || /^[A-Za-z]:/.test(segment))
  ) {
    throw new HTTPException(400, { message: `${label}不合法` });
  }
  return segments;
}

/** 纯路径越界检查（导出便于跨平台单测）。 */
export function isPathWithinRoot(root: string, target: string, pathImpl: typeof path = path): boolean {
  const resolvedRoot = pathImpl.resolve(root);
  const resolvedTarget = pathImpl.resolve(target);
  if (resolvedRoot === resolvedTarget) return true;
  const prefix = resolvedRoot.endsWith(pathImpl.sep) ? resolvedRoot : `${resolvedRoot}${pathImpl.sep}`;
  return resolvedTarget.startsWith(prefix);
}

function assertPathWithinRoot(root: string, target: string): void {
  if (!isPathWithinRoot(root, target)) {
    throw new HTTPException(400, { message: '对象路径超出存储根目录' });
  }
}

function resolveRoot(config: FileStorageConfigRow): string {
  return path.resolve(resolveLocalRoot(config));
}

function resolveLocalLexicalPath(root: string, parsedKey: string): string {
  const target = path.resolve(root, ...parseStoragePathSegments(parsedKey, { label: '对象 Key' }));
  assertPathWithinRoot(root, target);
  return target;
}

/**
 * 解析本地存储对象文件路径：先做字面路径 containment，再对已存在的对象做 realpath 校验，
 * 防止通过符号链接/Junction 逃出存储根目录。对象不存在时返回字面路径，由调用方按原语义处理 ENOENT。
 */
export async function resolveLocalObjectPath(config: FileStorageConfigRow, objectKey: string): Promise<string> {
  const root = resolveRoot(config);
  const target = resolveLocalLexicalPath(root, objectKey);
  let realRoot = root;
  try {
    realRoot = await fs.realpath(root);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  try {
    const realTarget = await fs.realpath(target);
    assertPathWithinRoot(realRoot, realTarget);
    return realTarget;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return target;
    throw err;
  }
}

/** 解析本地存储目录（对象前缀）路径并校验 realpath 位于根目录内。 */
export async function resolveLocalDirectoryPath(
  config: FileStorageConfigRow,
  prefix: string,
  directoryLabel = '浏览路径',
): Promise<string> {
  const root = resolveRoot(config);
  const segments = parseStoragePathSegments(prefix, { allowEmpty: true, label: directoryLabel });
  const directory = path.resolve(root, ...segments);
  assertPathWithinRoot(root, directory);
  const realRoot = await fs.realpath(root).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return root;
    throw err;
  });
  try {
    const realDirectory = await fs.realpath(directory);
    assertPathWithinRoot(realRoot, realDirectory);
    return realDirectory;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new HTTPException(404, { message: '目录不存在' });
    }
    throw err;
  }
}

/** 解析本地写入目标路径：校验字面路径并确认最近已存在的父目录 realpath 仍在根目录内。 */
export async function resolveLocalUploadPath(config: FileStorageConfigRow, objectKey: string): Promise<string> {
  const root = resolveRoot(config);
  const target = resolveLocalLexicalPath(root, objectKey);
  const realRoot = await fs.realpath(root).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return root;
    throw err;
  });
  let parent = path.dirname(target);
  while (parent !== root && isPathWithinRoot(root, parent)) {
    try {
      const realParent = await fs.realpath(parent);
      assertPathWithinRoot(realRoot, realParent);
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      if (parent === root) break;
      parent = path.dirname(parent);
    }
  }
  return target;
}
