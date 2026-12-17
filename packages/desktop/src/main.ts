import { existsSync, mkdirSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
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
import { startStudio, type StudioHandle } from '@xuemint/studio';
import { BrowserController } from './browser/controller.js';
import { prepareBundledFfmpeg } from './ffmpeg.js';
import { installMenu } from './menu.js';
import {
  carryStudioSettings,
  readStoredRoot,
  studioRoot,
  studioUiDir,
  workspaceFile,
  writeStoredRoot,
} from './paths.js';
import { initUpdater, checkForUpdatesQuietly, downloadUpdate, installUpdate, updateState } from './updater.js';
import { clampBounds, readBounds, writeBounds, type Bounds } from './window-state.js';

const BACKGROUND = '#08090a';
const WINDOW_STATE = 'window-state.json';
/* Same values as the UI's --surface / --text-soft tokens, so the native
   window controls sit inside the app title bar instead of a white OS strip. */
const TITLEBAR_HEIGHT = 38;
const TITLEBAR_THEMES = {
  dark: { color: '#101011', symbolColor: '#c3bfba' },
  light: { color: '#ffffff', symbolColor: '#494c50' },
} as const;
const preloadPath = fileURLToPath(new URL('./preload.cjs', import.meta.url));

let studio: StudioHandle | null = null;
let studioOrigin = '';
let projectsRoot = '';
let mainWindow: BrowserWindow | null = null;
let browser: BrowserController | null = null;
let started = false;
let quitting = false;

app.setName('Xuemint Studio');

/* Reference pages never get to bypass a certificate error. */
app.on('certificate-error', (event, _contents, _url, _error, _certificate, callback) => {
  event.preventDefault();
  callback(false);
});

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
    throw new Error('Only web links can be opened outside Xuemint Studio.');
  }
  await shell.openExternal(parsed.toString());
}

function assertCaller(event: IpcMainInvokeEvent): void {
  if (webOrigin(event.sender.getURL()) !== studioOrigin) {
    throw new Error('Refusing a call from outside Xuemint Studio.');
  }
}

function stringArg(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 8192) {
    throw new TypeError(`${label} must be a non-empty string.`);
  }
  return value;
}

function browserTab(value: unknown): string {
  const tabId = stringArg(value, 'A browser tab');
  if (tabId.length > 80) throw new TypeError('A browser tab id is too long.');
  return tabId;
}

function activeBrowser(): BrowserController {
  if (browser === null) throw new Error('The browser is not available yet.');
  return browser;
}

function windowStateFile(): string {
  return join(app.getPath('userData'), WINDOW_STATE);
}

function appIconPath(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'icon.png')
    : join(app.getAppPath(), 'build', 'icon.png');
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
  projectsRoot = root;

  ipcMain.handle('xuemint:workspace-root', (event) => {
    assertCaller(event);
    return { root: projectsRoot };
  });

  ipcMain.handle('xuemint:workspace-choose', async (event) => {
    assertCaller(event);
    const override = process.env.XUEMINT_STUDIO_ROOT?.trim();
    if (override !== undefined && override !== '') {
      throw new Error('The projects folder is fixed by the XUEMINT_STUDIO_ROOT environment variable.');
    }
    const result = await showOpenDialog(event, {
      title: 'Choose the projects folder',
      defaultPath: projectsRoot,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || result.filePaths[0] === undefined) {
      return { root: projectsRoot, changed: false, restarting: false };
    }
    const next = resolve(result.filePaths[0]);
    if (next === projectsRoot) return { root: projectsRoot, changed: false, restarting: false };
    const options = {
      type: 'question' as const,
      title: 'Change projects folder',
      message: `Use "${next}" for future projects?`,
      detail: 'Xuemint Studio will restart to switch. Existing projects stay on disk; the library will open the new folder. Your providers and agent settings come along.',
      buttons: ['Restart now', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    };
    const parent = BrowserWindow.fromWebContents(event.sender);
    const answer = parent === null ? await dialog.showMessageBox(options) : await dialog.showMessageBox(parent, options);
    if (answer.response !== 0) return { root: projectsRoot, changed: false, restarting: false };
    try {
      mkdirSync(next, { recursive: true });
      carryStudioSettings(projectsRoot, next);
      writeStoredRoot(workspaceFile(app), next);
    } catch (error) {
      throw new Error(`Could not save the projects folder: ${messageOf(error)}`);
    }
    projectsRoot = next;
    /* Give the IPC reply time to reach the window before the restart. */
    setTimeout(() => {
      app.relaunch();
      app.exit(0);
    }, 350);
    return { root: next, changed: true, restarting: true };
  });

  ipcMain.handle('xuemint:reveal', async (event, raw: unknown) => {
    assertCaller(event);
    const target = await realpath(stringArg(raw, 'A file path'));
    const relation = relative(await realpath(root), target);
    if (relation === '..' || relation.startsWith(`..${sep}`) || isAbsolute(relation)) {
      throw new Error('Refusing to reveal a file outside the Studio.');
    }
    shell.showItemInFolder(target);
  });

  ipcMain.handle('xuemint:open-external', async (event, raw: unknown) => {
    assertCaller(event);
    await openExternal(stringArg(raw, 'A web address'));
  });

  ipcMain.handle('xuemint:pick-folder', async (event) => {
    assertCaller(event);
    const result = await showOpenDialog(event, {
      title: 'Choose a project folder',
      properties: ['openDirectory', 'createDirectory'],
    });
    return result.canceled ? null : result.filePaths[0] ?? null;
  });

  ipcMain.handle('xuemint:pick-files', async (event) => {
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

  ipcMain.handle('xuemint:version', (event) => {
    assertCaller(event);
    return app.getVersion();
  });

  ipcMain.handle('xuemint:update-state', (event) => {
    assertCaller(event);
    return updateState();
  });

  ipcMain.handle('xuemint:update-check', async (event) => {
    assertCaller(event);
    await checkForUpdatesQuietly();
    return updateState();
  });

  ipcMain.handle('xuemint:update-download', async (event) => {
    assertCaller(event);
    await downloadUpdate();
    return updateState();
  });

  ipcMain.handle('xuemint:update-install', async (event) => {
    assertCaller(event);
    await installUpdate();
    return updateState();
  });

  ipcMain.handle('xuemint:titlebar-theme', (event, raw: unknown) => {
    assertCaller(event);
    if (raw !== 'dark' && raw !== 'light') throw new TypeError('Title bar theme must be dark or light.');
    if (process.platform !== 'win32' || mainWindow === null || mainWindow.isDestroyed()) return;
    mainWindow.setTitleBarOverlay({ ...TITLEBAR_THEMES[raw], height: TITLEBAR_HEIGHT });
  });

  ipcMain.handle('xuemint:browser-state', (event) => {
    assertCaller(event);
    return activeBrowser().state();
  });
  ipcMain.handle('xuemint:browser-create', (event, raw: unknown) => {
    assertCaller(event);
    if (raw !== undefined) return activeBrowser().create(stringArg(raw, 'A web address'));
    return activeBrowser().create();
  });
  ipcMain.handle('xuemint:browser-close', (event, raw: unknown) => {
    assertCaller(event);
    activeBrowser().close(browserTab(raw));
  });
  ipcMain.handle('xuemint:browser-select', (event, raw: unknown) => {
    assertCaller(event);
    activeBrowser().select(browserTab(raw));
  });
  ipcMain.handle('xuemint:browser-navigate', (event, rawTab: unknown, rawUrl: unknown) => {
    assertCaller(event);
    return activeBrowser().navigate(browserTab(rawTab), stringArg(rawUrl, 'A web address'));
  });
  ipcMain.handle('xuemint:browser-back', (event, raw: unknown) => {
    assertCaller(event);
    activeBrowser().back(browserTab(raw));
  });
  ipcMain.handle('xuemint:browser-forward', (event, raw: unknown) => {
    assertCaller(event);
    activeBrowser().forward(browserTab(raw));
  });
  ipcMain.handle('xuemint:browser-reload', (event, raw: unknown) => {
    assertCaller(event);
    activeBrowser().reload(browserTab(raw));
  });
  ipcMain.handle('xuemint:browser-stop', (event, raw: unknown) => {
    assertCaller(event);
    activeBrowser().stop(browserTab(raw));
  });
  ipcMain.handle('xuemint:browser-bounds', (event, raw: unknown) => {
    assertCaller(event);
    activeBrowser().setBounds(raw);
  });
  ipcMain.handle('xuemint:browser-visible', (event, raw: unknown) => {
    assertCaller(event);
    if (typeof raw !== 'boolean') throw new TypeError('Browser visibility must be a boolean.');
    activeBrowser().setVisible(raw);
  });
  ipcMain.handle('xuemint:browser-capture', (event, raw: unknown) => {
    assertCaller(event);
    return activeBrowser().capture(browserTab(raw));
  });
  ipcMain.handle('xuemint:browser-clear', async (event) => {
    assertCaller(event);
    await activeBrowser().clearData();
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
    title: 'Xuemint Studio',
    icon: appIconPath(),
    backgroundColor: BACKGROUND,
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    ...(process.platform === 'win32'
      ? { titleBarOverlay: { ...TITLEBAR_THEMES.dark, height: TITLEBAR_HEIGHT } }
      : {}),
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
    },
  });
  mainWindow = win;
  browser = new BrowserController(win, (snapshot) => {
    if (!win.isDestroyed()) win.webContents.send('xuemint:browser-event', snapshot);
  });

  win.once('ready-to-show', () => win.show());
  win.on('close', () => {
    try {
      writeBounds(windowStateFile(), win.getNormalBounds());
    } catch (error) {
      console.error('Could not save the window position.', error);
    }
  });
  win.on('closed', () => {
    browser?.dispose();
    browser = null;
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

/**
 * First launch without the installer's choice or an env override: ask once where projects go.
 * Returns null when the person quits, so startup stops cleanly.
 */
async function chooseRootOnFirstLaunch(): Promise<string | null> {
  const fallback = studioRoot(app);
  const file = workspaceFile(app);
  const answer = await dialog.showMessageBox({
    type: 'question',
    title: 'Xuemint Studio',
    message: 'Where should Xuemint Studio keep your projects?',
    detail: `Each new film gets its own folder inside this projects folder, with its media, renders and motion workspace kept together.\n\nDefault: ${fallback}\n\nYou can change this later in Settings.`,
    buttons: ['Choose folder…', 'Use the default', 'Quit'],
    defaultId: 0,
    cancelId: 2,
    noLink: true,
  });
  if (answer.response === 2) return null;
  let chosen = fallback;
  if (answer.response === 0) {
    const picked = await dialog.showOpenDialog({
      title: 'Choose the projects folder',
      defaultPath: fallback,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (!picked.canceled && picked.filePaths[0] !== undefined) chosen = resolve(picked.filePaths[0]);
  }
  try {
    mkdirSync(chosen, { recursive: true });
    writeStoredRoot(file, chosen);
  } catch (error) {
    console.error('Could not save the projects folder; using the default for now.', error);
  }
  return chosen;
}

async function start(): Promise<void> {
  if (started) return;
  started = true;
  if (process.platform === 'win32') app.setAppUserModelId('studio.xuemint.app');
  if (app.isPackaged) await prepareBundledFfmpeg(process.resourcesPath);

  const envRoot = process.env.XUEMINT_STUDIO_ROOT?.trim();
  let root: string;
  if (envRoot !== undefined && envRoot !== '') {
    root = studioRoot(app);
  } else {
    const stored = readStoredRoot(workspaceFile(app));
    if (stored !== null) {
      root = studioRoot(app, process.env, stored);
    } else {
      const chosen = await chooseRootOnFirstLaunch();
      if (chosen === null) {
        app.quit();
        return;
      }
      root = studioRoot(app, process.env, chosen);
    }
  }
  mkdirSync(root, { recursive: true });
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
  initUpdater();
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
      dialog.showErrorBox('Xuemint Studio could not start', messageOf(error));
      app.quit();
    });
}
