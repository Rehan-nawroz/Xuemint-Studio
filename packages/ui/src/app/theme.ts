import { useSyncExternalStore } from 'react';

export type Theme = 'dark' | 'light';
export const THEME_KEY = 'mintdit.theme';

const listeners = new Set<() => void>();
let current: Theme | null = null;

function preferred(): Theme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'dark';
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

export function readStoredTheme(): Theme | null {
  try {
    const value = window.localStorage.getItem(THEME_KEY);
    return value === 'light' || value === 'dark' ? value : null;
  } catch {
    return null;
  }
}

function apply(theme: Theme): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
}

function emit(): void {
  for (const listener of listeners) listener();
}

export function getTheme(): Theme {
  if (current === null) {
    current = readStoredTheme() ?? preferred();
    apply(current);
  }
  return current;
}

export function setTheme(theme: Theme, persist = true): void {
  current = theme;
  apply(theme);
  if (persist) {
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
    current = readStoredTheme() ?? preferred();
    apply(current);
    emit();
  });
}
