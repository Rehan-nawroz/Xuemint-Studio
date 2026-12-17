import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';

/** Browser rectangles are in CSS pixels relative to the window.contentView. */
type BrowserBounds = { x: number; y: number; width: number; height: number };

type BrowserTabView = {
  id: string;
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  favicon: string | null;
  error: string | null;
};

type BrowserSnapshot = { tabs: BrowserTabView[]; activeTabId: string | null; visible: boolean };

const browser = {
  state: (): Promise<BrowserSnapshot> => ipcRenderer.invoke('xuemint:browser-state') as Promise<BrowserSnapshot>,
  create: (url?: string): Promise<string> => ipcRenderer.invoke('xuemint:browser-create', url) as Promise<string>,
  close: (tabId: string): Promise<void> => ipcRenderer.invoke('xuemint:browser-close', tabId) as Promise<void>,
  select: (tabId: string): Promise<void> => ipcRenderer.invoke('xuemint:browser-select', tabId) as Promise<void>,
  navigate: (tabId: string, url: string): Promise<string | null> =>
    ipcRenderer.invoke('xuemint:browser-navigate', tabId, url) as Promise<string | null>,
  back: (tabId: string): Promise<void> => ipcRenderer.invoke('xuemint:browser-back', tabId) as Promise<void>,
  forward: (tabId: string): Promise<void> => ipcRenderer.invoke('xuemint:browser-forward', tabId) as Promise<void>,
  reload: (tabId: string): Promise<void> => ipcRenderer.invoke('xuemint:browser-reload', tabId) as Promise<void>,
  stop: (tabId: string): Promise<void> => ipcRenderer.invoke('xuemint:browser-stop', tabId) as Promise<void>,
  setBounds: (bounds: BrowserBounds | null): Promise<void> => ipcRenderer.invoke('xuemint:browser-bounds', bounds) as Promise<void>,
  setVisible: (visible: boolean): Promise<void> => ipcRenderer.invoke('xuemint:browser-visible', visible) as Promise<void>,
  capture: (tabId: string): Promise<string | null> => ipcRenderer.invoke('xuemint:browser-capture', tabId) as Promise<string | null>,
  clearData: (): Promise<void> => ipcRenderer.invoke('xuemint:browser-clear') as Promise<void>,
  onEvent: (listener: (snapshot: BrowserSnapshot) => void): (() => void) => {
    const wrapped = (_event: IpcRendererEvent, snapshot: BrowserSnapshot): void => listener(snapshot);
    ipcRenderer.on('xuemint:browser-event', wrapped);
    return () => ipcRenderer.removeListener('xuemint:browser-event', wrapped);
  },
};

type UpdateStatus = 'unsupported' | 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'error';

type UpdateState = {
  status: UpdateStatus;
  currentVersion: string;
  version: string | null;
  notes: string;
  percent: number | null;
  error: string | null;
  checkedAt: number | null;
};

const updates = {
  state: (): Promise<UpdateState> => ipcRenderer.invoke('xuemint:update-state') as Promise<UpdateState>,
  check: (): Promise<UpdateState> => ipcRenderer.invoke('xuemint:update-check') as Promise<UpdateState>,
  download: (): Promise<UpdateState> => ipcRenderer.invoke('xuemint:update-download') as Promise<UpdateState>,
  install: (): Promise<UpdateState> => ipcRenderer.invoke('xuemint:update-install') as Promise<UpdateState>,
  onEvent: (listener: (state: UpdateState) => void): (() => void) => {
    const wrapped = (_event: IpcRendererEvent, state: UpdateState): void => listener(state);
    ipcRenderer.on('xuemint:update-event', wrapped);
    return () => ipcRenderer.removeListener('xuemint:update-event', wrapped);
  },
};

type WorkspaceInfo = { root: string };
type WorkspaceChoice = { root: string; changed: boolean; restarting: boolean };

const workspace = {
  root: (): Promise<WorkspaceInfo> => ipcRenderer.invoke('xuemint:workspace-root') as Promise<WorkspaceInfo>,
  choose: (): Promise<WorkspaceChoice> => ipcRenderer.invoke('xuemint:workspace-choose') as Promise<WorkspaceChoice>,
};

const bridge = {
  workspace,
  reveal: (path: string): Promise<void> => ipcRenderer.invoke('xuemint:reveal', path) as Promise<void>,
  openExternal: (url: string): Promise<void> => ipcRenderer.invoke('xuemint:open-external', url) as Promise<void>,
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke('xuemint:pick-folder') as Promise<string | null>,
  pickFiles: (): Promise<string[]> => ipcRenderer.invoke('xuemint:pick-files') as Promise<string[]>,
  version: (): Promise<string> => ipcRenderer.invoke('xuemint:version') as Promise<string>,
  setTitleBarTheme: (theme: 'dark' | 'light'): Promise<void> => ipcRenderer.invoke('xuemint:titlebar-theme', theme) as Promise<void>,
  updates,
  browser,
  platform: process.platform,
};

contextBridge.exposeInMainWorld('xuemint', bridge);

export type XuemintBridge = typeof bridge;
