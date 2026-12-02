import { randomUUID } from 'node:crypto';
import { session, WebContentsView, type BrowserWindow, type Session, type WebContents } from 'electron';
import { faviconDataUrl, MAX_FAVICON_BYTES } from './favicon.js';
import { browserTitle, clampBrowserBounds, MAX_BROWSER_TABS, normalizeBrowserUrl, type BrowserBounds } from './policy.js';

export type BrowserTabView = {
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
  tabs: BrowserTabView[];
  activeTabId: string | null;
  visible: boolean;
};

type Tab = BrowserTabView & { view: WebContentsView; slot: number; faviconSeq: number };

/**
 * Owns every native browser view for one window. Pages run sandboxed with no preload or
 * Node access, one persistent partition per tab slot, and all permission requests denied.
 */
export class BrowserController {
  private readonly tabs: Tab[] = [];
  private readonly sessions = new Map<number, Session>();
  private readonly configured = new WeakSet<Session>();
  private readonly slots = new Set<number>();
  private activeTabId: string | null = null;
  private visible = false;
  private bounds: BrowserBounds | null = null;

  constructor(private readonly win: BrowserWindow, private readonly send: (snapshot: BrowserSnapshot) => void) {}

  get count(): number {
    return this.tabs.length;
  }

  state(): BrowserSnapshot {
    return this.snapshot();
  }

  snapshot(): BrowserSnapshot {
    return {
      tabs: this.tabs.map(({ view: _view, slot: _slot, faviconSeq: _seq, ...tab }) => tab),
      activeTabId: this.activeTabId,
      visible: this.visible,
    };
  }

  private emit(): void {
    this.send(this.snapshot());
  }

  private nextSlot(): number {
    for (let slot = 0; slot < MAX_BROWSER_TABS; slot += 1) {
      if (!this.slots.has(slot)) return slot;
    }
    throw new Error('All browser tab sessions are in use.');
  }

  private browserSession(slot: number): Session {
    const existing = this.sessions.get(slot);
    if (existing !== undefined) return existing;
    const created = session.fromPartition(`persist:mintdit-browser-${slot}`);
    this.configureSession(created);
    this.sessions.set(slot, created);
    return created;
  }

  private configureSession(partition: Session): void {
    if (this.configured.has(partition)) return;
    this.configured.add(partition);
    partition.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    partition.setPermissionCheckHandler(() => false);
    partition.on('will-download', (event) => {
      event.preventDefault();
      const tab = this.tabs.find((entry) => entry.view.webContents.session === partition);
      if (tab !== undefined) this.fail(tab, 'Downloads are currently blocked.');
    });
  }

  create(raw?: string, select = true): string {
    if (this.tabs.length >= MAX_BROWSER_TABS) throw new Error(`The browser supports at most ${MAX_BROWSER_TABS} tabs.`);
    const url = raw === undefined ? null : normalizeBrowserUrl(raw);
    if (raw !== undefined && url === null) throw new Error('Only HTTP and HTTPS addresses can open here.');
    const slot = this.nextSlot();
    this.slots.add(slot);
    const view = new WebContentsView({
      webPreferences: {
        partition: `persist:mintdit-browser-${slot}`,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
      },
    });
    const tab: Tab = {
      id: `tab_${randomUUID()}`,
      url: url ?? '',
      title: 'New tab',
      loading: false,
      canGoBack: false,
      canGoForward: false,
      favicon: null,
      error: null,
      view,
      slot,
      faviconSeq: 0,
    };
    this.tabs.push(tab);
    this.win.contentView.addChildView(view);
    view.setVisible(false);
    this.bind(tab);
    if (url !== null) this.load(tab, url);
    if (select || this.activeTabId === null) this.activeTabId = tab.id;
    this.applyLayout();
    this.emit();
    return tab.id;
  }

  private bind(tab: Tab): void {
    const contents = tab.view.webContents;
    contents.on('page-title-updated', (_event, title) => {
      tab.title = browserTitle(title);
      this.refresh(tab);
    });
    contents.on('page-favicon-updated', (_event, favicons) => {
      const candidate = favicons.find((icon) => icon.startsWith('https://') || icon.startsWith('http://'));
      tab.favicon = null;
      tab.faviconSeq += 1;
      if (candidate !== undefined) void this.loadFavicon(tab, candidate, tab.faviconSeq);
      this.refresh(tab);
    });
    contents.on('did-start-loading', () => {
      tab.loading = true;
      tab.error = null;
      tab.favicon = null;
      tab.faviconSeq += 1;
      this.refresh(tab);
    });
    contents.on('did-stop-loading', () => {
      tab.loading = false;
      this.refresh(tab);
    });
    contents.on('did-navigate', (_event, url) => {
      this.adopt(tab, url);
    });
    contents.on('did-navigate-in-page', (_event, url) => {
      this.adopt(tab, url);
    });
    contents.on('did-fail-load', (_event, code, description, _url, isMainFrame) => {
      if (!isMainFrame || code === -3) return;
      this.fail(tab, description === '' ? 'The page could not load.' : description);
    });
    contents.on('render-process-gone', () => {
      this.fail(tab, 'The page stopped responding. Reload to try again.');
    });
    contents.on('will-navigate', (event, url) => {
      if (normalizeBrowserUrl(url) === null) {
        event.preventDefault();
        this.fail(tab, 'That address is not allowed in the browser.');
      }
    });
    contents.on('will-redirect', (event, url) => {
      if (normalizeBrowserUrl(url) === null) {
        event.preventDefault();
        this.fail(tab, 'That redirect is not allowed in the browser.');
      }
    });
    contents.setWindowOpenHandler(({ url }) => {
      if (normalizeBrowserUrl(url) === null) {
        this.fail(tab, 'A popup with an unsupported address was blocked.');
        return { action: 'deny' };
      }
      if (this.tabs.length >= MAX_BROWSER_TABS) {
        this.fail(tab, `A popup was blocked because ${MAX_BROWSER_TABS} tabs are already open.`);
        return { action: 'deny' };
      }
      try {
        this.create(url, true);
      } catch {
        this.fail(tab, 'The popup could not be opened.');
      }
      return { action: 'deny' };
    });
    contents.on('destroyed', () => {
      const index = this.tabs.findIndex((entry) => entry.id === tab.id);
      if (index >= 0) this.removeAt(index);
    });
  }

  /** Fetch the icon through the tab's own isolated session, never through the Studio page. */
  private async loadFavicon(tab: Tab, raw: string, seq: number): Promise<void> {
    try {
      const url = new URL(raw);
      if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username !== '' || url.password !== '') return;
      const response = await tab.view.webContents.session.fetch(url.toString(), {
        signal: AbortSignal.timeout(5000),
        redirect: 'follow',
      });
      if (!response.ok) return;
      const declared = Number(response.headers.get('content-length') ?? '0');
      if (Number.isFinite(declared) && declared > MAX_FAVICON_BYTES) return;
      const stream = response.body;
      if (stream === null) return;
      const reader = stream.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_FAVICON_BYTES) {
          await reader.cancel().catch(() => undefined);
          return;
        }
        chunks.push(value);
      }
      const bytes = new Uint8Array(total);
      let at = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, at);
        at += chunk.byteLength;
      }
      const dataUrl = faviconDataUrl(bytes);
      if (dataUrl === null || seq !== tab.faviconSeq || !this.tabs.includes(tab)) return;
      tab.favicon = dataUrl;
      this.refresh(tab);
    } catch {
      /* A missing or slow icon falls back to the globe; the page stays usable. */
    }
  }

  private load(tab: Tab, url: string): void {
    tab.url = url;
    tab.error = null;
    tab.favicon = null;
    tab.faviconSeq += 1;
    void tab.view.webContents.loadURL(url).catch((error: unknown) => {
      if (tab.error === null) this.fail(tab, error instanceof Error ? error.message : 'The page could not load.');
    });
  }

  private adopt(tab: Tab, raw: string): void {
    tab.url = raw.slice(0, 2048);
    this.refresh(tab);
  }

  private fail(tab: Tab, message: string): void {
    tab.error = message;
    this.refresh(tab);
  }

  private refresh(tab: Tab): void {
    const contents = tab.view.webContents;
    if (!contents.isDestroyed()) {
      tab.canGoBack = contents.navigationHistory.canGoBack();
      tab.canGoForward = contents.navigationHistory.canGoForward();
      const current = contents.getURL();
      if (current !== '') tab.url = current.slice(0, 2048);
    }
    this.emit();
  }

  select(id: string): void {
    if (!this.tabs.some((tab) => tab.id === id)) return;
    this.activeTabId = id;
    this.applyLayout();
    this.emit();
  }

  navigate(id: string, raw: string): string | null {
    const tab = this.tabs.find((entry) => entry.id === id);
    if (tab === undefined) return 'That browser tab no longer exists.';
    const url = normalizeBrowserUrl(raw);
    if (url === null) return 'Only HTTP and HTTPS addresses can open here.';
    this.load(tab, url);
    return null;
  }

  back(id: string): void {
    const tab = this.tabs.find((entry) => entry.id === id);
    if (tab === undefined) return;
    const history = tab.view.webContents.navigationHistory;
    if (history.canGoBack()) history.goBack();
  }

  forward(id: string): void {
    const tab = this.tabs.find((entry) => entry.id === id);
    if (tab === undefined) return;
    const history = tab.view.webContents.navigationHistory;
    if (history.canGoForward()) history.goForward();
  }

  reload(id: string): void {
    const tab = this.tabs.find((entry) => entry.id === id);
    if (tab === undefined || tab.url === '') return;
    tab.view.webContents.reload();
  }

  stop(id: string): void {
    const tab = this.tabs.find((entry) => entry.id === id);
    if (tab === undefined) return;
    tab.view.webContents.stop();
  }

  close(id: string): void {
    const index = this.tabs.findIndex((entry) => entry.id === id);
    if (index < 0) return;
    this.removeAt(index);
    this.emit();
  }

  private removeAt(index: number): void {
    const tab = this.tabs[index];
    if (tab === undefined) return;
    this.tabs.splice(index, 1);
    this.slots.delete(tab.slot);
    this.win.contentView.removeChildView(tab.view);
    if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close();
    if (this.activeTabId === tab.id) {
      const next = this.tabs[Math.min(index, this.tabs.length - 1)];
      this.activeTabId = next?.id ?? null;
    }
    this.applyLayout();
  }

  setBounds(raw: unknown): void {
    if (raw === null || typeof raw !== 'object') {
      this.bounds = null;
    } else {
      const rect = raw as BrowserBounds;
      this.bounds = clampBrowserBounds(
        { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        this.win.getContentBounds(),
      );
    }
    this.applyLayout();
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.applyLayout();
  }

  private applyLayout(): void {
    for (const tab of this.tabs) {
      const active = tab.id === this.activeTabId && this.visible && this.bounds !== null;
      tab.view.setVisible(active);
      if (active && this.bounds !== null) tab.view.setBounds(this.bounds);
    }
  }

  async capture(id: string): Promise<string | null> {
    const tab = this.tabs.find((entry) => entry.id === id);
    if (tab === undefined || tab.view.webContents.isDestroyed()) return null;
    const image = await tab.view.webContents.capturePage();
    if (image.isEmpty()) return null;
    return `data:image/png;base64,${image.toPNG().toString('base64')}`;
  }

  async clearData(): Promise<void> {
    this.closeAll();
    for (const partition of this.sessions.values()) {
      await partition.clearStorageData();
      await partition.clearCache();
      await partition.clearAuthCache();
    }
    this.emit();
  }

  closeAll(): void {
    for (const tab of [...this.tabs]) {
      this.win.contentView.removeChildView(tab.view);
      if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close();
    }
    this.tabs.splice(0, this.tabs.length);
    this.slots.clear();
    this.activeTabId = null;
    this.applyLayout();
  }

  dispose(): void {
    this.closeAll();
    this.sessions.clear();
  }
}
