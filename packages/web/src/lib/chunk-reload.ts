/**
 * 发版后懒加载 chunk 失效的自动恢复。
 *
 * 生产构建使用带 hash 的静态资源，发版会删除旧产物；旧标签页仍可能持有旧 chunk 地址。
 * 当错误真正触发 Error Boundary 或成为未处理的 Promise 拒绝时，整页刷新一次获取新版本。
 * 投机预取会自行 catch 失败，因此不会被这里的全局监听误触发。
 */

export type ChunkReloadEntry = 'admin' | 'member' | 'approval';

type ReloadStorage = Pick<Storage, 'getItem' | 'setItem'>;

export interface ChunkReloadAttemptOptions {
  entry?: ChunkReloadEntry;
  storage?: ReloadStorage | null;
  now?: number;
  online?: boolean;
  reload?: () => void;
  cooldownMs?: number;
}

export const CHUNK_RELOAD_COOLDOWN_MS = 30_000;

const CHUNK_LOAD_ERROR_PATTERN =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS for/i;

let activeEntry: ChunkReloadEntry = 'admin';
const installedEntries = new Set<ChunkReloadEntry>();

/** 识别浏览器 / Vite 在动态模块或预加载资源失败时抛出的错误。 */
export function isChunkLoadError(error: unknown): boolean {
  if (error === null || error === undefined) return false;
  if (typeof error === 'string') return CHUNK_LOAD_ERROR_PATTERN.test(error);
  if (typeof error !== 'object') return false;
  const record = error as { name?: unknown; message?: unknown };
  return (
    record.name === 'ChunkLoadError' ||
    (typeof record.message === 'string' && CHUNK_LOAD_ERROR_PATTERN.test(record.message))
  );
}

function getSessionStorage(): ReloadStorage | null {
  try {
    return typeof globalThis.sessionStorage === 'undefined' ? null : globalThis.sessionStorage;
  } catch {
    return null;
  }
}

function browserIsOnline(): boolean {
  return typeof globalThis.navigator === 'undefined' || globalThis.navigator.onLine !== false;
}

function reloadPage(): void {
  globalThis.location.reload();
}

/**
 * 对 chunk 错误执行一次受冷却窗口保护的整页刷新。
 *
 * 时间戳写入当前标签页的 sessionStorage（经入口 Storage facade 按部署标识隔离），
 * 30 秒内重复失败不再自动刷新，避免服务端持续异常或缓存未更新时形成刷新死循环。
 * 存储不可用时直接放弃自动恢复，保留错误页的手动重试入口。
 */
export function attemptChunkReload(error: unknown, options: ChunkReloadAttemptOptions = {}): boolean {
  if (!isChunkLoadError(error)) return false;
  if (!(options.online ?? browserIsOnline())) return false;

  const entry = options.entry ?? activeEntry;
  const storage = options.storage === undefined ? getSessionStorage() : options.storage;
  if (!storage) return false;

  const now = options.now ?? Date.now();
  const cooldownMs = options.cooldownMs ?? CHUNK_RELOAD_COOLDOWN_MS;
  const storageKey = `chunk-reload:${entry}`;

  try {
    const previous = storage.getItem(storageKey);
    if (previous !== null) {
      const previousAt = Number(previous);
      if (Number.isFinite(previousAt) && now - previousAt < cooldownMs) return false;
    }
    storage.setItem(storageKey, String(now));
  } catch {
    return false;
  }

  (options.reload ?? reloadPage)();
  return true;
}

/**
 * 在入口渲染前安装全局兜底，处理未被 Error Boundary 接住的动态 import 失败。
 * 返回的清理函数主要供测试或热更新场景使用。
 */
export function installChunkReloadRecovery(entry: ChunkReloadEntry): () => void {
  activeEntry = entry;
  if (installedEntries.has(entry) || typeof globalThis.addEventListener !== 'function') return () => {};

  installedEntries.add(entry);
  const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
    if (attemptChunkReload(event.reason, { entry })) event.preventDefault();
  };
  globalThis.addEventListener('unhandledrejection', handleUnhandledRejection);
  return () => {
    installedEntries.delete(entry);
    globalThis.removeEventListener('unhandledrejection', handleUnhandledRejection);
  };
}
