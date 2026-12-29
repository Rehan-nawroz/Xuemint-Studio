import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { XuemintError } from '@xuemint/schema';
import { CdpSession, evaluate, findChrome, waitForPageTarget } from './html-art.js';

/** One element carrying a `data-automation-id`, as the UI automation channel sees it. */
export type PageElement = {
  id: string;
  label: string;
  tag: string;
  rect: { x: number; y: number; width: number; height: number };
  visible: boolean;
};

export type PageInspect = {
  url: string;
  title: string;
  width: number;
  height: number;
  elements: number;
  activeAutomationId: string | null;
  activeTag: string | null;
};

export type PageModifiers = { shift?: boolean; alt?: boolean; ctrl?: boolean; command?: boolean };

export type PageClickOptions = {
  id?: string;
  x?: number;
  y?: number;
  button?: 'left' | 'right' | 'middle';
  count?: number;
  modifiers?: PageModifiers;
};

export type PageScreenshotOptions = {
  out?: string;
  id?: string;
  base64?: boolean;
};

export type PageScreenshot = {
  out?: string;
  width: number;
  height: number;
  png?: string;
};

export type PageSessionOptions = {
  url: string;
  width?: number;
  height?: number;
  chrome?: string;
  timeoutMs?: number;
  waitMs?: number;
};

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = address !== null && typeof address === 'object' ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function modifierMask(modifiers: PageModifiers | undefined): number {
  if (modifiers === undefined) return 0;
  let mask = 0;
  if (modifiers.alt === true) mask |= 1;
  if (modifiers.ctrl === true) mask |= 2;
  if (modifiers.command === true) mask |= 4;
  if (modifiers.shift === true) mask |= 8;
  return mask;
}

type KeyDef = { key: string; code: string; vk: number; text?: string };

const NAMED_KEYS: Record<string, KeyDef> = {
  enter: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' },
  return: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' },
  escape: { key: 'Escape', code: 'Escape', vk: 27 },
  esc: { key: 'Escape', code: 'Escape', vk: 27 },
  tab: { key: 'Tab', code: 'Tab', vk: 9 },
  space: { key: ' ', code: 'Space', vk: 32, text: ' ' },
  backspace: { key: 'Backspace', code: 'Backspace', vk: 8 },
  delete: { key: 'Delete', code: 'Delete', vk: 46 },
  insert: { key: 'Insert', code: 'Insert', vk: 45 },
  arrowup: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
  arrowdown: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
  arrowleft: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
  arrowright: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
  home: { key: 'Home', code: 'Home', vk: 36 },
  end: { key: 'End', code: 'End', vk: 35 },
  pageup: { key: 'PageUp', code: 'PageUp', vk: 33 },
  pagedown: { key: 'PageDown', code: 'PageDown', vk: 34 },
};

const PUNCT_KEYS: Record<string, { code: string; vk: number }> = {
  ',': { code: 'Comma', vk: 188 },
  '.': { code: 'Period', vk: 190 },
  '/': { code: 'Slash', vk: 191 },
  ';': { code: 'Semicolon', vk: 186 },
  "'": { code: 'Quote', vk: 222 },
  '[': { code: 'BracketLeft', vk: 219 },
  ']': { code: 'BracketRight', vk: 221 },
  '\\': { code: 'Backslash', vk: 220 },
  '-': { code: 'Minus', vk: 189 },
  '=': { code: 'Equal', vk: 187 },
  '`': { code: 'Backquote', vk: 192 },
};

const SHIFTED_DIGITS: Record<string, string> = {
  '1': '!',
  '2': '@',
  '3': '#',
  '4': '$',
  '5': '%',
  '6': '^',
  '7': '&',
  '8': '*',
  '9': '(',
  '0': ')',
};

function keyDefinition(token: string, modifiers: number): KeyDef {
  const lower = token.toLowerCase();
  const named = NAMED_KEYS[lower];
  if (named !== undefined) return named;
  const fn = /^f([1-9]|1[0-2])$/i.exec(token);
  if (fn !== null) {
    const n = Number(fn[1]);
    return { key: `F${n}`, code: `F${n}`, vk: 111 + n };
  }
  if (/^[a-z]$/i.test(token)) {
    const upper = token.toUpperCase();
    const key = (modifiers & 8) !== 0 ? upper : lower;
    return { key, code: `Key${upper}`, vk: upper.charCodeAt(0), ...((modifiers & 7) === 0 ? { text: key } : {}) };
  }
  if (/^[0-9]$/.test(token)) {
    const key = (modifiers & 8) !== 0 ? (SHIFTED_DIGITS[token] ?? token) : token;
    return { key, code: `Digit${token}`, vk: token.charCodeAt(0), ...((modifiers & 7) === 0 ? { text: key } : {}) };
  }
  const punct = PUNCT_KEYS[token];
  if (punct !== undefined) {
    return { key: token, code: punct.code, vk: punct.vk, ...((modifiers & 7) === 0 ? { text: token } : {}) };
  }
  throw new XuemintError('INVALID_ARGS', `Unknown key "${token}".`, { key: token });
}

function parseKeyCombo(combo: string): { token: string; modifiers: number } {
  const parts = combo
    .split('+')
    .map((part) => part.trim())
    .filter((part) => part !== '');
  if (parts.length === 0) throw new XuemintError('INVALID_ARGS', 'ui.key needs a key such as Space, Escape or Cmd+Z.', {});
  const token = parts.pop()!;
  let modifiers = 0;
  for (const part of parts) {
    switch (part.toLowerCase()) {
      case 'cmd':
      case 'command':
      case 'meta':
        modifiers |= 4;
        break;
      case 'ctrl':
      case 'control':
        modifiers |= 2;
        break;
      case 'alt':
      case 'option':
        modifiers |= 1;
        break;
      case 'shift':
        modifiers |= 8;
        break;
      default:
        throw new XuemintError('INVALID_ARGS', `Unknown modifier "${part}" in key "${combo}".`, { key: combo });
    }
  }
  return { token, modifiers };
}

/**
 * One persistent headless Chrome/Edge page driven over the DevTools protocol for the control
 * channel's `ui.*` methods: inspect the page, list elements by `data-automation-id`, click,
 * type, send keys and screenshot. The page stays open between calls so UI state carries over.
 */
export class PageSession {
  private readonly width: number;
  private readonly height: number;
  private readonly timeoutMs: number;
  private readonly waitMs: number;
  private child: ChildProcess | null = null;
  private socket: WebSocket | null = null;
  private session: CdpSession | null = null;
  private profile = '';
  private started: Promise<void> | null = null;
  private closed = false;

  constructor(private readonly options: PageSessionOptions) {
    this.width = options.width ?? 1440;
    this.height = options.height ?? 900;
    this.timeoutMs = options.timeoutMs ?? 30000;
    this.waitMs = options.waitMs ?? 500;
  }

  private async launch(): Promise<void> {
    const chrome = this.options.chrome ?? findChrome();
    if (chrome === null) {
      throw new XuemintError('CHROME_MISSING', 'No Chrome or Edge was found for page automation; set XUEMINT_CHROME.', {});
    }
    this.profile = await mkdtemp(join(tmpdir(), 'xuemint-page-'));
    const port = await freePort();
    const child = spawn(
      chrome,
      [
        '--headless=new',
        `--remote-debugging-port=${port}`,
        `--user-data-dir=${join(this.profile, 'profile')}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--hide-scrollbars',
        '--mute-audio',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        `--window-size=${this.width},${this.height}`,
        'about:blank',
      ],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    );
    this.child = child;
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
      if (stderr.length > 4000) stderr = stderr.slice(-2000);
    });
    try {
      const wsUrl = await waitForPageTarget(port, this.timeoutMs);
      const socket = new WebSocket(wsUrl);
      this.socket = socket;
      await new Promise<void>((resolve, reject) => {
        socket.onopen = () => resolve();
        socket.onerror = () => reject(new Error('Could not connect to the browser DevTools socket.'));
      });
      const session = new CdpSession(socket);
      this.session = session;
      await session.send('Page.enable');
      await session.send('Runtime.enable');
      await session.send('Emulation.setDeviceMetricsOverride', {
        width: this.width,
        height: this.height,
        deviceScaleFactor: 1,
        mobile: false,
      });
      const loaded = session.waitFor('Page.loadEventFired', this.timeoutMs);
      await session.send('Page.navigate', { url: this.options.url });
      await loaded;
      if (this.waitMs > 0) await sleep(this.waitMs);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      await this.close();
      throw new XuemintError('IO_FAILED', `Page automation failed: ${detail}`, { cause: detail, stderr: stderr.trim() });
    }
  }

  async start(): Promise<void> {
    if (this.closed) throw new XuemintError('INVALID_ARGS', 'The page session is closed.', {});
    this.started ??= this.launch();
    await this.started;
  }

  /** Evaluate one JavaScript expression in the page and return its JSON value. */
  async evaluate<T = unknown>(expression: string): Promise<T> {
    await this.start();
    const value = await evaluate(this.session!, expression, this.timeoutMs);
    return value as T;
  }

  private async elementInfo(id: string): Promise<{ rect: { x: number; y: number; width: number; height: number }; visible: boolean } | null> {
    return this.evaluate(
      `(() => {
        const id = ${JSON.stringify(id)};
        for (const el of document.querySelectorAll('[data-automation-id]')) {
          if (el.getAttribute('data-automation-id') !== id) continue;
          const r = el.getBoundingClientRect();
          const st = getComputedStyle(el);
          return {
            rect: { x: r.left, y: r.top, width: r.width, height: r.height },
            visible: r.width > 0 && r.height > 0 && st.display !== 'none' && st.visibility !== 'hidden' && st.opacity !== '0'
          };
        }
        return null;
      })()`,
    );
  }

  async inspect(): Promise<PageInspect> {
    return this.evaluate(
      `(() => {
        let count = 0;
        for (const el of document.querySelectorAll('[data-automation-id]')) {
          const r = el.getBoundingClientRect();
          const st = getComputedStyle(el);
          if (r.width > 0 && r.height > 0 && st.display !== 'none' && st.visibility !== 'hidden' && st.opacity !== '0') count++;
        }
        const a = document.activeElement;
        return {
          url: location.href,
          title: document.title,
          width: window.innerWidth,
          height: window.innerHeight,
          elements: count,
          activeAutomationId: a && a.getAttribute ? a.getAttribute('data-automation-id') : null,
          activeTag: a && a.tagName ? a.tagName.toLowerCase() : null
        };
      })()`,
    );
  }

  async elements(prefix?: string): Promise<PageElement[]> {
    const wanted = prefix ?? '';
    return this.evaluate(
      `(() => {
        const prefix = ${JSON.stringify(wanted)};
        const out = [];
        for (const el of document.querySelectorAll('[data-automation-id]')) {
          const id = el.getAttribute('data-automation-id') || '';
          if (!id || (prefix && !id.startsWith(prefix))) continue;
          const r = el.getBoundingClientRect();
          const st = getComputedStyle(el);
          const visible = r.width > 0 && r.height > 0 && st.display !== 'none' && st.visibility !== 'hidden' && st.opacity !== '0';
          if (!visible) continue;
          const label = (el.getAttribute('aria-label') || (el.textContent || '').replace(/\\s+/g, ' ').trim()).slice(0, 120);
          out.push({
            id,
            label,
            tag: el.tagName.toLowerCase(),
            rect: { x: r.left, y: r.top, width: r.width, height: r.height },
            visible
          });
        }
        return out;
      })()`,
    );
  }

  async click(target: PageClickOptions): Promise<{ clicked: string | { x: number; y: number }; x: number; y: number }> {
    await this.start();
    let x: number;
    let y: number;
    let clicked: string | { x: number; y: number };
    if (target.id !== undefined) {
      const found = await this.elementInfo(target.id);
      if (found === null) throw new XuemintError('INVALID_ARGS', `No element with automation id "${target.id}".`, { id: target.id });
      if (!found.visible) throw new XuemintError('INVALID_ARGS', `Element "${target.id}" is not visible.`, { id: target.id });
      x = found.rect.x + found.rect.width / 2;
      y = found.rect.y + found.rect.height / 2;
      clicked = target.id;
    } else if (typeof target.x === 'number' && typeof target.y === 'number' && Number.isFinite(target.x) && Number.isFinite(target.y)) {
      x = target.x;
      y = target.y;
      clicked = { x, y };
    } else {
      throw new XuemintError('INVALID_ARGS', 'ui.click needs an element id or x and y.', {});
    }
    const button = target.button ?? 'left';
    if (button !== 'left' && button !== 'right' && button !== 'middle') {
      throw new XuemintError('INVALID_ARGS', `Unknown mouse button "${String(target.button)}".`, {});
    }
    const count = Math.max(1, Math.min(3, Math.floor(target.count ?? 1)));
    const modifiers = modifierMask(target.modifiers);
    await this.session!.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    for (let index = 1; index <= count; index += 1) {
      await this.session!.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, clickCount: index, modifiers });
      await this.session!.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, clickCount: index, modifiers });
    }
    await sleep(120);
    return { clicked, x, y };
  }

  async type(text: string): Promise<{ typed: number }> {
    await this.start();
    if (text.length > 0) await this.session!.send('Input.insertText', { text });
    await sleep(80);
    return { typed: text.length };
  }

  async key(combo: string): Promise<{ key: string }> {
    await this.start();
    const { token, modifiers } = parseKeyCombo(combo);
    const def = keyDefinition(token, modifiers);
    const base = {
      key: def.key,
      code: def.code,
      windowsVirtualKeyCode: def.vk,
      nativeVirtualKeyCode: def.vk,
      modifiers,
    };
    await this.session!.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      ...base,
      ...(def.text !== undefined && (modifiers & 7) === 0 ? { text: def.text } : {}),
    });
    await this.session!.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    await sleep(80);
    return { key: combo };
  }

  async screenshot(options: PageScreenshotOptions = {}): Promise<PageScreenshot> {
    await this.start();
    let clip: { x: number; y: number; width: number; height: number } | undefined;
    if (options.id !== undefined) {
      const found = await this.elementInfo(options.id);
      if (found === null) throw new XuemintError('INVALID_ARGS', `No element with automation id "${options.id}".`, { id: options.id });
      if (!found.visible) throw new XuemintError('INVALID_ARGS', `Element "${options.id}" is not visible.`, { id: options.id });
      clip = {
        x: Math.round(found.rect.x),
        y: Math.round(found.rect.y),
        width: Math.max(1, Math.round(found.rect.width)),
        height: Math.max(1, Math.round(found.rect.height)),
      };
    }
    const message = await this.session!.send('Page.captureScreenshot', {
      format: 'png',
      ...(clip === undefined ? {} : { clip: { ...clip, scale: 1 } }),
    });
    const data = (message.result as { data?: string } | undefined)?.data;
    if (data === undefined) throw new XuemintError('IO_FAILED', 'The browser returned no screenshot data.', {});
    if (options.out !== undefined) {
      await mkdir(dirname(options.out), { recursive: true });
      await writeFile(options.out, Buffer.from(data, 'base64'));
    }
    const width = clip === undefined ? this.width : clip.width;
    const height = clip === undefined ? this.height : clip.height;
    return {
      ...(options.out === undefined ? {} : { out: options.out }),
      width,
      height,
      ...(options.out === undefined || options.base64 === true ? { png: data } : {}),
    };
  }

  async close(): Promise<void> {
    this.closed = true;
    const socket = this.socket;
    const child = this.child;
    const profile = this.profile;
    this.socket = null;
    this.child = null;
    this.session = null;
    this.profile = '';
    try {
      socket?.close();
    } catch {
      // Already closed.
    }
    try {
      child?.kill();
    } catch {
      // Already exited.
    }
    if (profile !== '') await rm(profile, { recursive: true, force: true }).catch(() => undefined);
  }
}
