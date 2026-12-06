/** Types for the narrow bridge the desktop shell exposes on window.xuemint. */

export type BrowserBounds = { x: number; y: number; width: number; height: number };

export type BrowserTabState = {
  id: string;
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  favicon: string | null;
  error: string | null;
};

export type BrowserSnapshot = {
  tabs: BrowserTabState[];
  activeTabId: string | null;
  visible: boolean;
};

export type BrowserBridge = {
  state(): Promise<BrowserSnapshot>;
  create(url?: string): Promise<string>;
  close(tabId: string): Promise<void>;
  select(tabId: string): Promise<void>;
  navigate(tabId: string, url: string): Promise<string | null>;
  back(tabId: string): Promise<void>;
  forward(tabId: string): Promise<void>;
  reload(tabId: string): Promise<void>;
  stop(tabId: string): Promise<void>;
  setBounds(bounds: BrowserBounds | null): Promise<void>;
  setVisible(visible: boolean): Promise<void>;
  capture(tabId: string): Promise<string | null>;
  clearData(): Promise<void>;
  onEvent(listener: (snapshot: BrowserSnapshot) => void): () => void;
};

export type XuemintBridge = {
  reveal(path: string): void | Promise<void>;
  openExternal(url: string): void | Promise<void>;
  pickFolder?(): Promise<string | null>;
  pickFiles?(): Promise<string[]>;
  version?(): Promise<string>;
  setTitleBarTheme?(theme: 'dark' | 'light'): Promise<void>;
  browser?: BrowserBridge;
  platform?: string;
};

declare global {
  interface Window {
    xuemint?: XuemintBridge;
  }
}

export {};
