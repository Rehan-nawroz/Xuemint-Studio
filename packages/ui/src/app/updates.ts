import { useCallback, useEffect, useState } from 'react';
import type { IconName } from '../components/Icon.js';
import type { UpdateState } from '../bridge.js';

/** What a version number should look like wherever it is printed. */
export function versionLabel(version: string | null): string {
  if (version === null || version.trim() === '') return 'Development build';
  return version.startsWith('v') ? version : `v${version}`;
}

function prettyVersion(version: string | null): string {
  return versionLabel(version);
}

export type UpdateView = {
  tone: 'accent' | 'muted' | 'ready' | 'danger';
  icon: IconName;
  label: string;
  title: string;
  action: 'download' | 'install' | 'retry' | null;
  percent: number | null;
};

/**
 * The title bar only carries an update when there is something to do, so a
 * quiet check never adds noise. Return null and the pill is not drawn.
 */
export function updateView(state: UpdateState | null): UpdateView | null {
  if (state === null) return null;
  switch (state.status) {
    case 'available':
      return {
        tone: 'accent',
        icon: 'import',
        label: `Update to ${prettyVersion(state.version)}`,
        title: `Download ${prettyVersion(state.version)} in the background`,
        action: 'download',
        percent: null,
      };
    case 'downloading': {
      const percent = Math.round(Math.max(0, Math.min(100, state.percent ?? 0)));
      return {
        tone: 'muted',
        icon: 'import',
        label: `Updating ${percent}%`,
        title: `Downloading ${prettyVersion(state.version)}`,
        action: null,
        percent,
      };
    }
    case 'ready':
      return {
        tone: 'ready',
        icon: 'refresh',
        label: 'Restart to update',
        title: `${prettyVersion(state.version)} is downloaded. Restart to install it.`,
        action: 'install',
        percent: null,
      };
    case 'error':
      return {
        tone: 'danger',
        icon: 'refresh',
        label: 'Update failed',
        title: state.error ?? 'The update could not be fetched. Try again.',
        action: 'retry',
        percent: null,
      };
    default:
      return null;
  }
}

/** One sentence for the Settings → About block. */
export function updateStatusLine(state: UpdateState | null): string {
  if (state === null) return 'Updates are only available in the installed desktop app.';
  switch (state.status) {
    case 'unsupported':
      return 'This is a development build, so it does not update itself.';
    case 'checking':
      return 'Checking GitHub Releases for a newer build…';
    case 'available':
      return `${prettyVersion(state.version)} is available to download.`;
    case 'downloading':
      return `Downloading ${prettyVersion(state.version)} — ${Math.round(state.percent ?? 0)}%.`;
    case 'ready':
      return `${prettyVersion(state.version)} is downloaded and ready to install.`;
    case 'error':
      return state.error === null ? 'The last update check did not finish.' : `Update check failed: ${state.error}`;
    default:
      return state.checkedAt === null ? 'Not checked yet.' : 'You are on the latest version.';
  }
}

export function updateActionLabel(state: UpdateState | null): string {
  if (state === null) return 'Check for updates';
  if (state.status === 'available') return `Download ${prettyVersion(state.version)}`;
  if (state.status === 'downloading') return 'Downloading…';
  if (state.status === 'ready') return 'Restart and install';
  if (state.status === 'checking') return 'Checking…';
  return 'Check for updates';
}

export type UpdatesApi = {
  state: UpdateState | null;
  /** False in the browser preview and in any build without the desktop bridge. */
  supported: boolean;
  check(): void;
  download(): void;
  install(): void;
};

export function useUpdates(): UpdatesApi {
  const bridge = typeof window === 'undefined' ? undefined : window.xuemint?.updates;
  const [state, setState] = useState<UpdateState | null>(null);

  useEffect(() => {
    if (bridge === undefined) return;
    let live = true;
    bridge
      .state()
      .then((next) => {
        if (live) setState(next);
      })
      .catch(() => {
        // A failed read leaves the version blank; the app still runs.
      });
    const off = bridge.onEvent((next) => {
      if (live) setState(next);
    });
    return () => {
      live = false;
      off();
    };
  }, [bridge]);

  const check = useCallback(() => {
    void bridge?.check().then(setState).catch(() => {});
  }, [bridge]);
  const download = useCallback(() => {
    void bridge?.download().then(setState).catch(() => {});
  }, [bridge]);
  const install = useCallback(() => {
    void bridge?.install().then(setState).catch(() => {});
  }, [bridge]);

  return { state, supported: bridge !== undefined, check, download, install };
}
