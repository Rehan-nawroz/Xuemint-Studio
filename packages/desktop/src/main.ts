import { existsSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  screen,
  session,
  shell,
  type IpcMainInvokeEvent,
  type OpenDialogOptions,
  type OpenDialogReturnValue,
} from 'electron';
import { startStudio, type StudioHandle } from '@mintdit/studio';
import { prepareBundledFfmpeg } from './ffmpeg.js';
import { installMenu } from './menu.js';
import { studioRoot, studioUiDir } from './paths.js';
import { clampBounds, readBounds, writeBounds, type Bounds } from './window-state.js';

const BACKGROUND = '#17191b';
const WINDOW_STATE = 'window-state.json';
const preloadPath = fileURLToPath(new URL('./preload.cjs', import.meta.url));

let studio: StudioHandle | null = null;
let studioOrigin = '';
let mainWindow: BrowserWindow | null = null;
let started = false;
let quitting = false;

app.setName('Mintdit Studio');

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function webOrigin(target: string): string | null {
  try {
    const parsed = new URL(target);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

async function openExternal(target: string): Promise<void> {
  const parsed = new URL(target);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only web links can be opened outside Mintdit Studio.');
  }
  await shell.openExternal(parsed.toString());
}

function assertCaller(event: IpcMainInvokeEvent): void {
  if (webOrigin(event.sender.getURL()) !== studioOrigin) {
    throw new Error('Refusing a call from outside Mintdit Studio.');
  }
}

function stringArg(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 8192) {
    throw new TypeError(`${label} must be a non-empty string.`);
  }
  return value;
}

function windowStateFile(): string {
  return join(app.getPath('userData'), WINDOW_STATE);
}

function defaultBounds(): Bounds {
  const area = screen.getPrimaryDisplay().workArea;
  const width = Math.min(1440, area.width);
  const height = Math.min(900, area.height);
  return {
    x: area.x + Math.round((area.width - width) / 2),
    y: area.y + Math.round((area.height - height) / 2),
    width,
    height,
  };
}

async function showOpenDialog(event: IpcMainInvokeEvent, options: OpenDialogOptions): Promise<OpenDialogReturnValue> {
  const parent = BrowserWindow.fromWebContents(event.sender);
  return parent === null ? dialog.showOpenDialog(options) : dialog.showOpenDialog(parent, options);
}

function registerIpc(root: string, origin: string): void {
  studioOrigin = origin;

  ipcMain.handle('mintdit:reveal', async (event, raw: unknown) => {
    assertCaller(event);
    const target = await realpath(stringArg(raw, 'A file path'));
    const relation = relative(await realpath(root), target);
    if (relation === '..' || relation.startsWith(`..${sep}`) || isAbsolute(relation)) {
      throw new Error('Refusing to reveal a file outside the Studio.');
    }
    shell.showItemInFolder(target);
  });

  ipcMain.handle('mintdit:open-external', async (event, raw: unknown) => {
    assertCaller(event);
    await openExternal(stringArg(raw, 'A web address'));
  });

  ipcMain.handle('mintdit:pick-folder', async (event) => {
    assertCaller(event);
    const result = await showOpenDialog(event, {
      title: 'Choose a project folder',
      properties: ['openDirectory', 'createDirectory'],
    });
    return result.canceled ? null : result.filePaths[0] ?? null;
  });

  ipcMain.handle('mintdit:pick-files', async (event) => {
    assertCaller(event);
    const result = await showOpenDialog(event, {
      title: 'Import media',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: 'Media',
          extensions: ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v', 'mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'png', 'jpg', 'jpeg', 'webp'],
        },
      ],
    });
    return result.canceled ? [] : result.filePaths;
  });

  ipcMain.handle('mintdit:version', (event) => {
    assertCaller(event);
    return app.getVersion();
  });
}

async function createWindow(): Promise<void> {
  if (studio === null) return;
  const bounds = clampBounds(readBounds(windowStateFile()) ?? defaultBounds(), screen.getAllDisplays());
  const win = new BrowserWindow({
    ...bounds,
    minWidth: 960,
    minHeight: 640,
    show: false,
    title: 'Mintdit Studio',
    backgroundColor: BACKGROUND,
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
    },
  });
  mainWindow = win;

  win.once('ready-to-show', () => win.show());
  win.on('close', () => {
    try {
      writeBounds(windowStateFile(), win.getNormalBounds());
    } catch (error) {
      console.error('Could not save the window position.', error);
    }
  });
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  win.webContents.on('will-navigate', (event, target) => {
    if (webOrigin(target) === studioOrigin) return;
    event.preventDefault();
    if (webOrigin(target) !== null) void openExternal(target).catch(() => undefined);
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (webOrigin(url) !== null) void openExternal(url).catch(() => undefined);
    return { action: 'deny' };
  });

  await win.loadURL(`${studio.url}?token=${encodeURIComponent(studio.token)}`);
  if (!win.isDestroyed() && !win.isVisible()) win.show();
}

async function start(): Promise<void> {
  if (started) return;
  started = true;
  if (process.platform === 'win32') app.setAppUserModelId('studio.mintdit.app');
  if (app.isPackaged) await prepareBundledFfmpeg(process.resourcesPath);

  const root = studioRoot(app);
  const uiDir = studioUiDir(app);
  const entry = join(uiDir, 'index.html');
  if (!existsSync(entry)) {
    throw new Error(`The Studio UI is missing at ${entry}. Run pnpm run build:ui first.`);
  }

  studio = await startStudio({ root, uiDir, host: '127.0.0.1', port: 0, version: app.getVersion() });
  const origin = new URL(studio.url).origin;
  registerIpc(root, origin);
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  installMenu(root);
  await createWindow();
}

const locked = app.requestSingleInstanceLock();
if (!locked) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow !== null) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
      return;
    }
    void createWindow();
  });

  app.on('activate', () => {
    if (mainWindow === null) void createWindow();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('before-quit', (event) => {
    if (studio === null || quitting) return;
    event.preventDefault();
    quitting = true;
    const current = studio;
    studio = null;
    const deadline = new Promise<void>((resolve) => setTimeout(resolve, 3000));
    void Promise.race([current.close(), deadline])
      .catch(() => undefined)
      .finally(() => app.quit());
  });

  void app.whenReady()
    .then(start)
    .catch((error: unknown) => {
      dialog.showErrorBox('Mintdit Studio could not start', messageOf(error));
      app.quit();
    });
}
