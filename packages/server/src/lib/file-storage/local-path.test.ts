import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import type { FileStorageConfigRow } from '../../db/schema';
import { isPathWithinRoot, parseStoragePathSegments, resolveLocalObjectPath } from './local-path';

let root = '';

beforeAll(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'zenith-local-path-'));
  await mkdir(path.join(root, 'uploads', 'folder'), { recursive: true });
  await writeFile(path.join(root, 'uploads', 'ok.txt'), 'ok');
  await writeFile(path.join(path.dirname(root), 'zenith-local-path-outside.txt'), 'outside');
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
  await rm(path.join(path.dirname(root), 'zenith-local-path-outside.txt'), { force: true });
});

function localConfig(): FileStorageConfigRow {
  return { provider: 'local', localRootPath: root, basePath: 'uploads' } as FileStorageConfigRow;
}

async function expectHttpError(fn: () => Promise<unknown>, status: number) {
  await expect(fn()).rejects.toMatchObject({ status });
}

describe('本地存储路径校验', () => {
  it('拒绝反斜杠、NUL、父目录/当前目录与盘符段', () => {
    for (const bad of ['..\\secret', 'a\\b', 'a\0b', '../secret', 'a/../b', 'C:/Windows', 'C:\\Windows']) {
      expect(() => parseStoragePathSegments(bad)).toThrow();
    }
    expect(parseStoragePathSegments('uploads/folder/file.txt')).toEqual(['uploads', 'folder', 'file.txt']);
    expect(parseStoragePathSegments('', { allowEmpty: true })).toEqual([]);
    expect(() => parseStoragePathSegments('', { allowEmpty: false })).toThrow();
  });

  it('Windows 与 POSIX 根目录 containment 判定一致', () => {
    expect(isPathWithinRoot('C:\\srv\\storage', 'C:\\srv\\storage\\uploads\\a.txt', path.win32)).toBe(true);
    expect(isPathWithinRoot('C:\\srv\\storage', 'C:\\srv\\secret.txt', path.win32)).toBe(false);
    expect(isPathWithinRoot('/srv/storage', '/srv/storage/uploads/a.txt', path.posix)).toBe(true);
    expect(isPathWithinRoot('/srv/storage', '/srv/secret.txt', path.posix)).toBe(false);
    expect(isPathWithinRoot('/srv/storage', '/srv/storage2/a.txt', path.posix)).toBe(false);
  });

  it('解析本地对象路径时阻止反斜杠/父目录越出根目录', async () => {
    const ok = await resolveLocalObjectPath(localConfig(), 'uploads/ok.txt');
    expect(ok).toBe(path.join(root, 'uploads', 'ok.txt'));

    await expectHttpError(
      () => resolveLocalObjectPath(localConfig(), 'uploads/..\\..\\zenith-local-path-outside.txt'),
      400,
    );
    await expectHttpError(() => resolveLocalObjectPath(localConfig(), '../zenith-local-path-outside.txt'), 400);
    await expectHttpError(() => resolveLocalObjectPath(localConfig(), '..\\zenith-local-path-outside.txt'), 400);
  });
});
