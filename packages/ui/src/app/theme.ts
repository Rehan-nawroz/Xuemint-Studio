import { useSyncExternalStore } from 'react';
import type {} from '../bridge.js';

export type Theme = 'dark' | 'light';
export const THEME_KEY = 'xuemint.theme';
export const DEFAULT_THEME: Theme = 'dark';

const listeners = new Set<() => void>();
let current: Theme | null = null;

function readThemeCookie(): Theme | null {
  try {
    const match = document.cookie.match(/(?:^|;\s*)xuemint\.theme=(dark|light)(?:;|$)/);
    return match?.[1] === 'light' || match?.[1] === 'dark' ? match[1] : null;
  } catch {
    return null;
  }
}

export function readStoredTheme(): Theme | null {
  const cookie = readThemeCookie();
  if (cookie !== null) return cookie;
  try {
    const value = window.localStorage.getItem(THEME_KEY);
    return value === 'light' || value === 'dark' ? value : null;
  } catch {
    return null;
  }
}

function writeThemeCookie(theme: Theme): void {
  try {
    document.cookie = `${THEME_KEY}=${theme}; Path=/; Max-Age=31536000; SameSite=Lax`;
  } catch {
    // A blocked cookie API should not stop the theme from switching.
  }
}

export function resolveTheme(stored: Theme | null): Theme {
  return stored ?? DEFAULT_THEME;
}

function apply(theme: Theme): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
  // Keep the native window controls in step with the app title bar (desktop shell only).
  void window.xuemint?.setTitleBarTheme?.(theme).catch(() => {});
}

function emit(): void {
  for (const listener of listeners) listener();
}

export function getTheme(): Theme {
  if (current === null) {
    current = resolveTheme(readStoredTheme());
    apply(current);
  }
  return current;
}

export function setTheme(theme: Theme, persist = true): void {
  current = theme;
  apply(theme);
  if (persist) {
    writeThemeCookie(theme);
    try {
      window.localStorage.setItem(THEME_KEY, theme);
    } catch {
      // A blocked storage API should not stop the theme from switching.
    }
  }
  emit();
}

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function initTheme(): void {
  getTheme();
}

export function useTheme(): { theme: Theme; setTheme: (theme: Theme) => void; toggle: () => void } {
  const theme = useSyncExternalStore(subscribeTheme, getTheme, () => 'dark' as const);
  return {
    theme,
    setTheme: (next) => setTheme(next),
    toggle: () => setTheme(theme === 'dark' ? 'light' : 'dark'),
  };
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== null && event.key !== THEME_KEY) return;
    current = resolveTheme(readStoredTheme());
    apply(current);
    emit();
  });
}
