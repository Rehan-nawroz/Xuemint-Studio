import { useSyncExternalStore } from 'react';
import type {} from '../bridge.js';

export type Theme = 'dark' | 'light';
export type ThemeMode = 'dark' | 'light' | 'system';
export type PaletteId = 'forest' | 'mint' | 'bee' | 'parchment';
export type MonitorTheme = 'follow' | 'dark' | 'light';
export type FontStyle = 'sans' | 'serif';
export type TextSize = 'small' | 'medium' | 'large';
export type ContentWidth = 'standard' | 'wide' | 'full';
export type FileIcons = 'studio' | 'rounded' | 'minimal';

export type Appearance = {
  themeMode: ThemeMode;
  palette: PaletteId;
  monitorTheme: MonitorTheme;
  builtinBrowser: boolean;
  fontStyle: FontStyle;
  textSize: TextSize;
  contentWidth: ContentWidth;
  fileIcons: FileIcons;
  blurEffects: boolean;
};

export const THEME_KEY = 'xuemint.theme';
export const APPEARANCE_KEY = 'xuemint.appearance';
export const DEFAULT_THEME: Theme = 'dark';

export const DEFAULT_APPEARANCE: Appearance = {
  themeMode: 'dark',
  palette: 'parchment',
  monitorTheme: 'follow',
  builtinBrowser: false,
  fontStyle: 'sans',
  textSize: 'small',
  contentWidth: 'standard',
  fileIcons: 'studio',
  blurEffects: true,
};

const THEME_MODES: readonly ThemeMode[] = ['dark', 'light', 'system'];
const PALETTES: readonly PaletteId[] = ['forest', 'mint', 'bee', 'parchment'];
const MONITOR_THEMES: readonly MonitorTheme[] = ['follow', 'dark', 'light'];
const FONT_STYLES: readonly FontStyle[] = ['sans', 'serif'];
const TEXT_SIZES: readonly TextSize[] = ['small', 'medium', 'large'];
const CONTENT_WIDTHS: readonly ContentWidth[] = ['standard', 'wide', 'full'];
const FILE_ICONS: readonly FileIcons[] = ['studio', 'rounded', 'minimal'];

const listeners = new Set<() => void>();
let current: Appearance | null = null;
let systemListenerInstalled = false;

function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value);
}

function readThemeCookie(): Theme | null {
  try {
    const match = document.cookie.match(/(?:^|;\s*)xuemint\.theme=(dark|light)(?:;|$)/);
    return match?.[1] === 'light' || match?.[1] === 'dark' ? match[1] : null;
  } catch {
    return null;
  }
}

function readLegacyTheme(): Theme | null {
  const cookie = readThemeCookie();
  if (cookie !== null) return cookie;
  try {
    const value = window.localStorage.getItem(THEME_KEY);
    return value === 'light' || value === 'dark' ? value : null;
  } catch {
    return null;
  }
}

export function readStoredTheme(): Theme | null {
  return readLegacyTheme();
}

function parseAppearance(value: unknown): Partial<Appearance> {
  if (typeof value !== 'object' || value === null) return {};
  const source = value as Record<string, unknown>;
  const parsed: Partial<Appearance> = {};
  if (isOneOf(source.themeMode, THEME_MODES)) parsed.themeMode = source.themeMode;
  if (isOneOf(source.palette, PALETTES)) parsed.palette = source.palette;
  if (isOneOf(source.monitorTheme, MONITOR_THEMES)) parsed.monitorTheme = source.monitorTheme;
  if (typeof source.builtinBrowser === 'boolean') parsed.builtinBrowser = source.builtinBrowser;
  if (isOneOf(source.fontStyle, FONT_STYLES)) parsed.fontStyle = source.fontStyle;
  if (isOneOf(source.textSize, TEXT_SIZES)) parsed.textSize = source.textSize;
  if (isOneOf(source.contentWidth, CONTENT_WIDTHS)) parsed.contentWidth = source.contentWidth;
  if (isOneOf(source.fileIcons, FILE_ICONS)) parsed.fileIcons = source.fileIcons;
  if (typeof source.blurEffects === 'boolean') parsed.blurEffects = source.blurEffects;
  return parsed;
}

function readCookieAppearance(): Partial<Appearance> {
  try {
    const match = document.cookie.match(/(?:^|;\s*)xuemint\.appearance=([^;]+)/);
    if (match?.[1] === undefined) return {};
    return parseAppearance(JSON.parse(decodeURIComponent(match[1])));
  } catch {
    return {};
  }
}

function readLocalAppearance(): Partial<Appearance> {
  try {
    const raw = window.localStorage.getItem(APPEARANCE_KEY);
    if (raw === null) return {};
    return parseAppearance(JSON.parse(raw));
  } catch {
    return {};
  }
}

/** Reads the saved appearance from the shared cookie and this origin's storage. */
export function readStoredAppearance(): Appearance | null {
  const cookie = readCookieAppearance();
  const local = readLocalAppearance();
  const stored = { ...local, ...cookie };
  if (Object.keys(stored).length > 0) return { ...DEFAULT_APPEARANCE, ...stored };
  const legacy = readLegacyTheme();
  if (legacy !== null) return { ...DEFAULT_APPEARANCE, themeMode: legacy };
  return null;
}

function writeStoredAppearance(appearance: Appearance): void {
  const json = JSON.stringify(appearance);
  try {
    window.localStorage.setItem(APPEARANCE_KEY, json);
  } catch {
    // A blocked storage API should not stop appearance changes.
  }
  try {
    document.cookie = `${APPEARANCE_KEY}=${encodeURIComponent(json)}; Path=/; Max-Age=31536000; SameSite=Lax`;
  } catch {
    // A blocked cookie API should not stop appearance changes.
  }
  const theme = resolveAppearanceTheme(appearance);
  try {
    window.localStorage.setItem(THEME_KEY, theme);
  } catch {
    // A blocked storage API should not stop appearance changes.
  }
  try {
    document.cookie = `${THEME_KEY}=${theme}; Path=/; Max-Age=31536000; SameSite=Lax`;
  } catch {
    // A blocked cookie API should not stop appearance changes.
  }
}

export function resolveTheme(stored: Theme | null): Theme {
  return stored ?? DEFAULT_THEME;
}

function systemTheme(): Theme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return DEFAULT_THEME;
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

export function resolveAppearanceTheme(appearance: Appearance): Theme {
  return appearance.themeMode === 'system' ? systemTheme() : appearance.themeMode;
}

function apply(appearance: Appearance): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const theme = resolveAppearanceTheme(appearance);
  root.dataset.theme = theme;
  root.dataset.themeMode = appearance.themeMode;
  root.dataset.palette = appearance.palette;
  root.dataset.monitorTheme = appearance.monitorTheme;
  root.dataset.fontStyle = appearance.fontStyle;
  root.dataset.textSize = appearance.textSize;
  root.dataset.contentWidth = appearance.contentWidth;
  root.dataset.fileIcons = appearance.fileIcons;
  root.dataset.blur = appearance.blurEffects ? 'on' : 'off';
  root.style.colorScheme = theme;
  // Keep the native window controls in step with the app title bar (desktop shell only).
  try {
    const result = window.xuemint?.setTitleBarTheme?.(theme);
    if (result !== undefined && typeof result.catch === 'function') void result.catch(() => {});
  } catch {
    // A missing title bar bridge must not stop appearance changes.
  }
}

function emit(): void {
  for (const listener of listeners) listener();
}

function installSystemListener(): void {
  if (systemListenerInstalled || typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
  systemListenerInstalled = true;
  const media = window.matchMedia('(prefers-color-scheme: light)');
  const onChange = (): void => {
    const appearance = getAppearance();
    if (appearance.themeMode !== 'system') return;
    current = { ...appearance };
    apply(current);
    emit();
  };
  if (typeof media.addEventListener === 'function') media.addEventListener('change', onChange);
  else if (typeof media.addListener === 'function') media.addListener(onChange);
}

export function getAppearance(): Appearance {
  if (current === null) {
    current = readStoredAppearance() ?? { ...DEFAULT_APPEARANCE };
    apply(current);
  }
  installSystemListener();
  return current;
}

export function setAppearance(patch: Partial<Appearance>, persist = true): void {
  const next = { ...getAppearance(), ...patch };
  current = next;
  apply(next);
  if (persist) writeStoredAppearance(next);
  emit();
}

export function getTheme(): Theme {
  return resolveAppearanceTheme(getAppearance());
}

export function setTheme(theme: Theme, persist = true): void {
  setAppearance({ themeMode: theme }, persist);
}

export function subscribeAppearance(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const subscribeTheme = subscribeAppearance;

export function initAppearance(): void {
  getAppearance();
}

export const initTheme = initAppearance;

export function useAppearance(): {
  appearance: Appearance;
  theme: Theme;
  setAppearance: (patch: Partial<Appearance>) => void;
} {
  const appearance = useSyncExternalStore(subscribeAppearance, getAppearance, () => DEFAULT_APPEARANCE);
  return {
    appearance,
    theme: resolveAppearanceTheme(appearance),
    setAppearance: (patch) => setAppearance(patch),
  };
}

export function useTheme(): { theme: Theme; setTheme: (theme: Theme) => void; toggle: () => void } {
  const theme = useSyncExternalStore(subscribeAppearance, getTheme, () => 'dark' as const);
  return {
    theme,
    setTheme: (next) => setTheme(next),
    toggle: () => setTheme(theme === 'dark' ? 'light' : 'dark'),
  };
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== null && event.key !== APPEARANCE_KEY && event.key !== THEME_KEY) return;
    current = readStoredAppearance() ?? { ...DEFAULT_APPEARANCE };
    apply(current);
    emit();
  });
}
