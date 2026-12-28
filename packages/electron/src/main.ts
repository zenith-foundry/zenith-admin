import { app, BrowserWindow, ipcMain, safeStorage, shell } from 'electron';

import fs from 'node:fs';
import path from 'node:path';
import { initUpdater, resolveWebIndexPath } from './updater';

const isDev = process.env.NODE_ENV === 'development';
const DEV_SERVER_ORIGIN = 'http://localhost:5373';

const SAFE_EXTERNAL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

/** 允许交给系统打开的外部地址（与 @zenith/shared/core 的 isSafeExternalUrl 保持一致，主进程不依赖 shared 包） */
function isSafeExternalUrl(value: string): boolean {
  if (/[\u0000-\u001F\u007F]/.test(value)) return false;
  try {
    return SAFE_EXTERNAL_PROTOCOLS.has(new URL(value).protocol);
  } catch {
    return false;
  }
}

/** 应用自身页面：打包后为 resources / userData 下的 file:// 资源，开发期为 Vite dev server */
function isAppOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    if (isDev && url.origin === DEV_SERVER_ORIGIN) return true;
    if (url.protocol !== 'file:') return false;
    const filePath = path.normalize(decodeURIComponent(url.pathname.replace(/^\/([A-Za-z]:)/, '$1')));
    const roots = [process.resourcesPath, app.getPath('userData')].map((root) => path.normalize(root) + path.sep);
    return roots.some((root) => filePath.startsWith(root));
  } catch {
    return false;
  }
}

let mainWindow: BrowserWindow | null = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    // macOS: 隐藏系统标题栏但保留红绿灯按钮（沉浸感更强）
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    // Windows/Linux: 完全无边框，使用自定义标题栏
    frame: process.platform !== 'darwin',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
    },
    // 初始不可见，加载完毕后再显示（防止闪烁）
    show: false,
    backgroundColor: '#ffffff',
  });

  if (isDev) {
    // 开发模式：连接 Vite dev server
    mainWindow.loadURL(DEV_SERVER_ORIGIN).catch(console.error);
    mainWindow.webContents.openDevTools();
  } else {
    // 生产模式：优先加载已应用的 Web 热更资源，否则加载打包内置的前端静态文件
    mainWindow.loadFile(resolveWebIndexPath()).catch(console.error);
  }

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
    mainWindow?.focus();
  });

  // 顶层导航只允许留在应用自身（打包后的 file:// 资源 / 开发期 Vite dev server）；
  // 其它目标一律拦截——http(s) 转交系统浏览器，避免页面被劫持到攻击者站点后借 preload API 行事
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (isAppOrigin(url)) return;
    event.preventDefault();
    if (isSafeExternalUrl(url)) shell.openExternal(url).catch(console.error);
    else console.warn('[shell] 已拦截非应用内导航:', url.slice(0, 200));
  });

  // 在系统浏览器中打开外部链接：只放行 http(s) / mailto，拒绝 file:（UNC 路径会触发 ShellExecute → NTLM 凭据外泄 / 启动可执行文件）等任意协议
  mainWindow.webContents.setWindowOpenHandler(({ url }: { url: string }) => {
    if (isSafeExternalUrl(url)) shell.openExternal(url).catch(console.error);
    else console.warn('[shell] 已拒绝打开非 http(s)/mailto 链接:', url.slice(0, 200));
    return { action: 'deny' };
  });

  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('window:maximized', true);
  });
  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('window:maximized', false);
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// ─── IPC 窗口控制 ──────────────────────────────────────────────────────────

ipcMain.on('window:minimize', () => mainWindow?.minimize());
ipcMain.on('window:maximize', () => {
  if (mainWindow?.isMaximized()) {
    mainWindow.unmaximize();
  } else {
    mainWindow?.maximize();
  }
});
ipcMain.on('window:close', () => mainWindow?.close());

let secureStoreLoaded = false;
const secureStore = new Map<string, string>();

function secureStoreFile(): string {
  return path.join(app.getPath('userData'), 'auth-secure-store.json');
}

function loadSecureStore(): void {
  if (secureStoreLoaded) return;
  secureStoreLoaded = true;
  try {
    const raw = fs.readFileSync(secureStoreFile(), 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed === 'object' && parsed !== null) {
      for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof value === 'string') secureStore.set(key, value);
      }
    }
  } catch {
    /* first launch or unreadable file starts empty */
  }
}

function persistSecureStore(): void {
  try {
    const file = secureStoreFile();
    if (secureStore.size === 0) {
      fs.rmSync(file, { force: true });
      return;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const snapshot: Record<string, string> = {};
    for (const [key, value] of secureStore) snapshot[key] = value;
    fs.writeFileSync(file, JSON.stringify(snapshot), { encoding: 'utf8', mode: 0o600 });
  } catch (error) {
    console.warn('[secure-store] write failed:', error instanceof Error ? error.message : error);
  }
}

function encryptionAvailable(): boolean {
  try {
    return safeStorage.isEncryptionAvailable();
  } catch {
    return false;
  }
}

function readSecureItem(key: string): string | null {
  if (typeof key !== 'string' || !key || !encryptionAvailable()) return null;
  loadSecureStore();
  const encoded = secureStore.get(key);
  if (!encoded) return null;
  try {
    return safeStorage.decryptString(Buffer.from(encoded, 'base64'));
  } catch {
    secureStore.delete(key);
    persistSecureStore();
    return null;
  }
}

function writeSecureItem(key: string, value: string): void {
  if (typeof key !== 'string' || !key || typeof value !== 'string') return;
  if (!encryptionAvailable()) {
    console.warn('[secure-store] encryption unavailable; token is not persisted');
    return;
  }
  loadSecureStore();
  try {
    secureStore.set(key, safeStorage.encryptString(value).toString('base64'));
    persistSecureStore();
  } catch (error) {
    console.warn('[secure-store] encrypt failed:', error instanceof Error ? error.message : error);
  }
}

function removeSecureItem(key: string): void {
  if (typeof key !== 'string' || !key) return;
  loadSecureStore();
  if (secureStore.delete(key)) persistSecureStore();
}

function clearSecureItems(prefix: string): void {
  if (typeof prefix !== 'string') return;
  loadSecureStore();
  let changed = false;
  for (const key of [...secureStore.keys()]) {
    if (key.startsWith(prefix)) {
      secureStore.delete(key);
      changed = true;
    }
  }
  if (changed) persistSecureStore();
}

function registerSecureStoreIpc(): void {
  ipcMain.on('secure-store:get', (event, key: unknown) => {
    event.returnValue = typeof key === 'string' ? readSecureItem(key) : null;
  });
  ipcMain.on('secure-store:set', (event, key: unknown, value: unknown) => {
    if (typeof key === 'string' && typeof value === 'string') writeSecureItem(key, value);
    event.returnValue = true;
  });
  ipcMain.on('secure-store:remove', (event, key: unknown) => {
    if (typeof key === 'string') removeSecureItem(key);
    event.returnValue = true;
  });
  ipcMain.on('secure-store:clear-prefix', (event, prefix: unknown) => {
    if (typeof prefix === 'string') clearSecureItems(prefix);
    event.returnValue = true;
  });
}

// ─── 应用生命周期 ──────────────────────────────────────────────────────────

app.whenReady().then(() => {
  registerSecureStoreIpc();
  createWindow();
  initUpdater(() => mainWindow);

  app.on('activate', () => {
    // macOS：点击 Dock 图标时重新创建窗口
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  // macOS 惯例：关闭所有窗口后应用仍留在 Dock
  if (process.platform !== 'darwin') app.quit();
});
