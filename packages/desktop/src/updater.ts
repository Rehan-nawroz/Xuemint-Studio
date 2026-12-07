import { app, BrowserWindow, dialog, type MessageBoxOptions, type MessageBoxReturnValue } from 'electron';
import { createRequire } from 'node:module';
import type { UpdateInfo } from 'electron-updater';

// electron-updater is CommonJS and publishes `autoUpdater` through a lazily defined
// getter that Node's ESM named-export detection cannot see, so `import { autoUpdater }
// from 'electron-updater'` throws "does not provide an export named 'autoUpdater'" at
// load time and the whole app fails to start. Require it instead; the type-only import
// above keeps full typing and is erased at compile time.
const { autoUpdater } = createRequire(import.meta.url)('electron-updater') as typeof import('electron-updater');

const CHECK_AFTER_START = 15_000;
const CHECK_EVERY = 4 * 60 * 60 * 1000;

let checking = false;
let manualCheck = false;

function focusedWindow(): BrowserWindow | null {
  return BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? null;
}

function showMessage(options: MessageBoxOptions): Promise<MessageBoxReturnValue> {
  const window = focusedWindow();
  return window === null ? dialog.showMessageBox(options) : dialog.showMessageBox(window, options);
}

function notesFor(info: UpdateInfo): string {
  if (typeof info.releaseNotes === 'string') return info.releaseNotes;
  if (Array.isArray(info.releaseNotes)) {
    return info.releaseNotes.map((note) => note.note ?? '').filter((note) => note !== '').join('\n\n');
  }
  return '';
}

function clearProgress(): void {
  focusedWindow()?.setProgressBar(-1);
}

async function offerDownload(info: UpdateInfo): Promise<void> {
  const notes = notesFor(info);
  const result = await showMessage({
    type: 'info',
    title: 'Update available',
    message: `Xuemint Studio ${info.version} is available.`,
    detail: notes === '' ? 'Download it now? The app will restart when it is ready to install.' : notes,
    buttons: ['Download update', 'Later'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  if (result.response !== 0) return;
  try {
    await autoUpdater.downloadUpdate();
  } catch (error) {
    console.error('The update download could not be started.', error);
    await showMessage({
      type: 'error',
      title: 'Update failed',
      message: 'The update could not be downloaded.',
      detail: 'Xuemint Studio will keep working. Try again later.',
      buttons: ['OK'],
    });
  }
}

async function offerInstall(info: UpdateInfo): Promise<void> {
  const result = await showMessage({
    type: 'info',
    title: 'Update ready',
    message: `Xuemint Studio ${info.version} is ready to install.`,
    detail: 'Restart now to finish the update. Your projects are kept in the Videos folder and are not touched.',
    buttons: ['Restart and install', 'Later'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  if (result.response === 0) autoUpdater.quitAndInstall(false, true);
}

async function runCheck(): Promise<void> {
  if (!app.isPackaged || checking) return;
  checking = true;
  try {
    await autoUpdater.checkForUpdates();
  } catch (error) {
    console.error('The update check failed.', error);
    if (manualCheck) {
      manualCheck = false;
      await showMessage({
        type: 'error',
        title: 'Update check failed',
        message: 'Xuemint Studio could not check for updates.',
        detail: 'Check your internet connection and try again.',
        buttons: ['OK'],
      });
    }
  } finally {
    checking = false;
  }
}

export function checkForUpdates(): void {
  manualCheck = true;
  void runCheck();
}

export function initUpdater(): void {
  if (!app.isPackaged) return;

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = console;

  autoUpdater.on('update-available', (info) => {
    manualCheck = false;
    void offerDownload(info);
  });
  autoUpdater.on('update-not-available', () => {
    if (!manualCheck) return;
    manualCheck = false;
    void showMessage({
      type: 'info',
      title: 'No updates',
      message: 'Xuemint Studio is up to date.',
      detail: `You are running version ${app.getVersion()}.`,
      buttons: ['OK'],
    });
  });
  autoUpdater.on('download-progress', (progress) => {
    focusedWindow()?.setProgressBar(Math.max(0, Math.min(1, progress.percent / 100)));
  });
  autoUpdater.on('update-downloaded', (info) => {
    clearProgress();
    void offerInstall(info);
  });
  autoUpdater.on('error', (error) => {
    clearProgress();
    console.error('The updater reported an error.', error);
  });

  setTimeout(() => void runCheck(), CHECK_AFTER_START).unref();
  setInterval(() => void runCheck(), CHECK_EVERY).unref();
}
