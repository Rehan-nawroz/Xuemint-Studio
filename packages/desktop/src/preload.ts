import { contextBridge, ipcRenderer } from 'electron';

const bridge = {
  reveal: (path: string): Promise<void> => ipcRenderer.invoke('mintdit:reveal', path) as Promise<void>,
  openExternal: (url: string): Promise<void> => ipcRenderer.invoke('mintdit:open-external', url) as Promise<void>,
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke('mintdit:pick-folder') as Promise<string | null>,
  pickFiles: (): Promise<string[]> => ipcRenderer.invoke('mintdit:pick-files') as Promise<string[]>,
  version: (): Promise<string> => ipcRenderer.invoke('mintdit:version') as Promise<string>,
  platform: process.platform,
};

contextBridge.exposeInMainWorld('mintdit', bridge);

export type MintditBridge = typeof bridge;
