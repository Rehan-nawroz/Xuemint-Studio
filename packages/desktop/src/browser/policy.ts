/** The browser keeps its own small policy layer so navigation rules stay testable without Electron. */

export const MAX_BROWSER_TABS = 8;
export const MAX_BROWSER_URL_LENGTH = 2048;

export type BrowserBounds = { x: number; y: number; width: number; height: number };

/**
 * Accept only credential-free HTTP(S) addresses. Bare hosts get https, while explicit
 * file, javascript, data and custom schemes are rejected rather than silently rewritten.
 */
export function normalizeBrowserUrl(raw: string): string | null {
  const text = raw.trim();
  if (text === '' || text.length > MAX_BROWSER_URL_LENGTH) return null;
  const candidate = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(text) ? text : `https://${text}`;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.hostname === '' || url.username !== '' || url.password !== '') return null;
  if (url.toString().length > MAX_BROWSER_URL_LENGTH) return null;
  return url.toString();
}

export function isBrowserUrl(raw: string): boolean {
  return normalizeBrowserUrl(raw) !== null;
}

/** Keep a native view inside the renderer's content rectangle, including after a dock resize. */
export function clampBrowserBounds(input: BrowserBounds, viewport: { width: number; height: number }): BrowserBounds | null {
  const values = [input.x, input.y, input.width, input.height, viewport.width, viewport.height];
  if (values.some((value) => !Number.isFinite(value))) return null;
  if (input.width < 1 || input.height < 1) return null;
  if (viewport.width < 1 || viewport.height < 1) return null;
  const x = Math.max(0, Math.min(Math.round(input.x), Math.floor(viewport.width) - 1));
  const y = Math.max(0, Math.min(Math.round(input.y), Math.floor(viewport.height) - 1));
  const width = Math.max(1, Math.min(Math.round(input.width), Math.floor(viewport.width) - x));
  const height = Math.max(1, Math.min(Math.round(input.height), Math.floor(viewport.height) - y));
  return { x, y, width, height };
}

export function browserTitle(raw: string): string {
  const text = raw.trim().replace(/\s+/g, ' ');
  return text === '' ? 'New tab' : text.slice(0, 160);
}
