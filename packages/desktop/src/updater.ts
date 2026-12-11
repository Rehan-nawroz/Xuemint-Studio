import { app, BrowserWindow, dialog, type MessageBoxOptions, type MessageBoxReturnValue } from 'electron';
import { createRequire } from 'node:module';
import type { ProgressInfo, UpdateInfo } from 'electron-updater';

// electron-updater is CommonJS and publishes `autoUpdater` through a lazily defined
// getter that Node's ESM named-export detection cannot see, so `import { autoUpdater }
// from 'electron-updater'` throws "does not provide an export named 'autoUpdater'" at
// load time and the whole app fails to start. Require it instead; the type-only import
// above keeps full typing and is erased at compile time.
const { autoUpdater } = createRequire(import.meta.url)('electron-updater') as typeof import('electron-updater');

const CHECK_AFTER_START = 12_000;
const CHECK_EVERY = 60 * 60 * 1000;

/** What the renderer needs to draw an update button without asking again. */
export type UpdateStatus = 'unsupported' | 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'error';

export type UpdateState = {
  status: UpdateStatus;
  /** The build that is running, straight from the packaged app metadata. */
  currentVersion: string;
  /** The build that has been offered, once one is known. */
  version: string | null;
  notes: string;
  /** Download completion from 0 to 100, or null when nothing is downloading. */
  percent: number | null;
  error: string | null;
  checkedAt: number | null;
};

let state: UpdateState = {
  status: app.isPackaged ? 'idle' : 'unsupported',
  currentVersion: app.getVersion(),
  version: null,
  notes: '',
  percent: null,
  error: null,
  checkedAt: null,
};

let checking = false;
/** True while a check started from the menu should still show its own dialog. */
let pendingPrompt = false;

export function updateState(): UpdateState {
  return { ...state };
}

/** The update button lives in the studio window, not in any web content. */
function broadcast(): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (window.isDestroyed()) continue;
    window.webContents.send('xuemint:update-event', state);
  }
}

function patch(next: Partial<UpdateState>): void {
  state = { ...state, ...next };
  broadcast();
}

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

function remember(info: UpdateInfo, status: UpdateStatus): void {
  patch({
    status,
    version: info.version,
    notes: notesFor(info),
    percent: status === 'ready' ? 100 : null,
    error: null,
    checkedAt: Date.now(),
  });
}

async function runCheck(interactive: boolean): Promise<void> {
  if (!app.isPackaged || checking) return;
  checking = true;
  pendingPrompt = interactive;
  patch({ status: 'checking', error: null });
  try {
    await autoUpdater.checkForUpdates();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error('The update check failed.', error);
    if (interactive) {
      patch({ status: 'error', error: detail, percent: null });
      await showMessage({
        type: 'error',
        title: 'Update check failed',
        message: 'Xuemint Studio could not check for updates.',
        detail: 'Check your internet connection and try again.',
        buttons: ['OK'],
      });
    } else {
      // A quiet check must not leave a warning in the title bar; try again later.
      patch({ status: 'idle', error: null, percent: null });
    }
  } finally {
    checking = false;
    pendingPrompt = false;
  }
}

export function checkForUpdates(): void {
  void runCheck(true);
}

/** The in-app button checks quietly; its own UI reports the result. */
export function checkForUpdatesQuietly(): Promise<void> {
  return runCheck(false);
}

export async function downloadUpdate(): Promise<void> {
  if (!app.isPackaged) return;
  if (state.status === 'downloading' || state.status === 'ready') return;
  if (state.version === null) {
    // No release has been offered yet, so look for one first.
    await runCheck(false);
  }
  if (state.status !== 'available') return;
  patch({ status: 'downloading', percent: 0, error: null });
  try {
    await autoUpdater.downloadUpdate();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    clearProgress();
    patch({ status: 'error', error: detail, percent: null });
  }
}

export async function installUpdate(): Promise<void> {
  if (!app.isPackaged || state.status !== 'ready') return;
  const result = await showMessage({
    type: 'info',
    title: 'Update ready',
    message: `Xuemint Studio ${state.version ?? ''} is ready to install.`,
    detail: 'Restart now to finish the update. Your projects are kept in the Videos folder and are not touched.',
    buttons: ['Restart and install', 'Later'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  if (result.response === 0) autoUpdater.quitAndInstall(false, true);
}

export function initUpdater(): void {
  if (!app.isPackaged) return;

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = console;

  autoUpdater.on('update-available', (info: UpdateInfo) => {
    remember(info, 'available');
    if (!pendingPrompt) return;
    pendingPrompt = false;
    void (async () => {
      const result = await showMessage({
        type: 'info',
        title: 'Update available',
        message: `Xuemint Studio ${info.version} is available.`,
        detail: notesFor(info) === '' ? 'Download it from the update button in the title bar, or from Settings → About.' : notesFor(info),
        buttons: ['Download now', 'Later'],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      });
      if (result.response === 0) await downloadUpdate();
    })();
  });

  autoUpdater.on('update-not-available', () => {
    patch({ status: 'idle', version: null, notes: '', percent: null, checkedAt: Date.now() });
    if (!pendingPrompt) return;
    pendingPrompt = false;
    void showMessage({
      type: 'info',
      title: 'No updates',
      message: 'Xuemint Studio is up to date.',
      detail: `You are running version ${state.currentVersion}.`,
      buttons: ['OK'],
    });
  });

  autoUpdater.on('download-progress', (progress: ProgressInfo) => {
    focusedWindow()?.setProgressBar(Math.max(0, Math.min(1, progress.percent / 100)));
    patch({ status: 'downloading', percent: Math.max(0, Math.min(100, progress.percent)) });
  });

  autoUpdater.on('update-downloaded', (info: UpdateInfo) => {
    clearProgress();
    remember(info, 'ready');
  });

  autoUpdater.on('error', (error: Error) => {
    clearProgress();
    console.error('The updater reported an error.', error);
    const surfaced = state.status === 'downloading' || pendingPrompt;
    patch(
      surfaced
        ? { status: 'error', error: error.message, percent: null }
        : { status: 'idle', error: null, percent: null },
    );
  });

  setTimeout(() => void runCheck(false), CHECK_AFTER_START).unref();
  setInterval(() => void runCheck(false), CHECK_EVERY).unref();
}
