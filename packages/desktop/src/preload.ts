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
  state: (): Promise<BrowserSnapshot> => ipcRenderer.invoke('mintdit:browser-state') as Promise<BrowserSnapshot>,
  create: (url?: string): Promise<string> => ipcRenderer.invoke('mintdit:browser-create', url) as Promise<string>,
  close: (tabId: string): Promise<void> => ipcRenderer.invoke('mintdit:browser-close', tabId) as Promise<void>,
  select: (tabId: string): Promise<void> => ipcRenderer.invoke('mintdit:browser-select', tabId) as Promise<void>,
  navigate: (tabId: string, url: string): Promise<string | null> =>
    ipcRenderer.invoke('mintdit:browser-navigate', tabId, url) as Promise<string | null>,
  back: (tabId: string): Promise<void> => ipcRenderer.invoke('mintdit:browser-back', tabId) as Promise<void>,
  forward: (tabId: string): Promise<void> => ipcRenderer.invoke('mintdit:browser-forward', tabId) as Promise<void>,
  reload: (tabId: string): Promise<void> => ipcRenderer.invoke('mintdit:browser-reload', tabId) as Promise<void>,
  stop: (tabId: string): Promise<void> => ipcRenderer.invoke('mintdit:browser-stop', tabId) as Promise<void>,
  setBounds: (bounds: BrowserBounds | null): Promise<void> => ipcRenderer.invoke('mintdit:browser-bounds', bounds) as Promise<void>,
  setVisible: (visible: boolean): Promise<void> => ipcRenderer.invoke('mintdit:browser-visible', visible) as Promise<void>,
  capture: (tabId: string): Promise<string | null> => ipcRenderer.invoke('mintdit:browser-capture', tabId) as Promise<string | null>,
  clearData: (): Promise<void> => ipcRenderer.invoke('mintdit:browser-clear') as Promise<void>,
  onEvent: (listener: (snapshot: BrowserSnapshot) => void): (() => void) => {
    const wrapped = (_event: IpcRendererEvent, snapshot: BrowserSnapshot): void => listener(snapshot);
    ipcRenderer.on('mintdit:browser-event', wrapped);
    return () => ipcRenderer.removeListener('mintdit:browser-event', wrapped);
  },
};

const bridge = {
  reveal: (path: string): Promise<void> => ipcRenderer.invoke('mintdit:reveal', path) as Promise<void>,
  openExternal: (url: string): Promise<void> => ipcRenderer.invoke('mintdit:open-external', url) as Promise<void>,
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke('mintdit:pick-folder') as Promise<string | null>,
  pickFiles: (): Promise<string[]> => ipcRenderer.invoke('mintdit:pick-files') as Promise<string[]>,
  version: (): Promise<string> => ipcRenderer.invoke('mintdit:version') as Promise<string>,
  setTitleBarTheme: (theme: 'dark' | 'light'): Promise<void> => ipcRenderer.invoke('mintdit:titlebar-theme', theme) as Promise<void>,
  browser,
  platform: process.platform,
};

contextBridge.exposeInMainWorld('mintdit', bridge);

export type MintditBridge = typeof bridge;
