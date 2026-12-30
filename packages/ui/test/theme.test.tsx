// @vitest-environment jsdom
import './setup.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  APPEARANCE_KEY,
  DEFAULT_APPEARANCE,
  DEFAULT_THEME,
  THEME_KEY,
  getAppearance,
  getTheme,
  readStoredAppearance,
  resolveAppearanceTheme,
  resolveTheme,
  setAppearance,
  setTheme,
} from '../src/app/theme.js';

beforeEach(() => {
  setAppearance(DEFAULT_APPEARANCE);
  window.localStorage.clear();
  document.cookie = `${APPEARANCE_KEY}=; Max-Age=0; Path=/`;
  document.cookie = `${THEME_KEY}=; Max-Age=0; Path=/`;
});

describe('appearance preference', () => {
  it('starts with the warm parchment palette and dark theme', () => {
    expect(DEFAULT_THEME).toBe('dark');
    expect(resolveTheme(null)).toBe('dark');
    expect(resolveTheme('light')).toBe('light');
    expect(DEFAULT_APPEARANCE).toMatchObject({
      themeMode: 'dark',
      palette: 'parchment',
      monitorTheme: 'follow',
      builtinBrowser: false,
      fontStyle: 'sans',
      textSize: 'small',
      contentWidth: 'standard',
      fileIcons: 'studio',
      blurEffects: true,
    });
    expect(resolveAppearanceTheme(DEFAULT_APPEARANCE)).toBe('dark');
  });

  it('switches between dark and light and remembers the choice', () => {
    const root = document.documentElement;
    expect(root.dataset.theme).toBe('dark');

    setAppearance({ themeMode: 'light' });

    expect(root.dataset.theme).toBe('light');
    expect(root.dataset.themeMode).toBe('light');
    expect(window.localStorage.getItem(APPEARANCE_KEY)).toContain('"themeMode":"light"');
    expect(document.cookie).toContain(`${APPEARANCE_KEY}=`);
    expect(readStoredAppearance()?.themeMode).toBe('light');
  });

  it('follows the system preference in system mode', () => {
    const original = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(prefers-color-scheme: light)',
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
    try {
      setAppearance({ themeMode: 'system' });
      expect(getTheme()).toBe('light');
      expect(document.documentElement.dataset.theme).toBe('light');
      expect(document.documentElement.dataset.themeMode).toBe('system');
    } finally {
      window.matchMedia = original;
    }
  });

  it('applies and persists every appearance customization', () => {
    setAppearance({
      palette: 'forest',
      monitorTheme: 'dark',
      builtinBrowser: true,
      fontStyle: 'serif',
      textSize: 'large',
      contentWidth: 'wide',
      fileIcons: 'rounded',
      blurEffects: false,
    });

    const root = document.documentElement;
    expect(root.dataset.palette).toBe('forest');
    expect(root.dataset.monitorTheme).toBe('dark');
    expect(root.dataset.fontStyle).toBe('serif');
    expect(root.dataset.textSize).toBe('large');
    expect(root.dataset.contentWidth).toBe('wide');
    expect(root.dataset.fileIcons).toBe('rounded');
    expect(root.dataset.blur).toBe('off');
    expect(readStoredAppearance()).toMatchObject({
      palette: 'forest',
      monitorTheme: 'dark',
      builtinBrowser: true,
      fontStyle: 'serif',
      textSize: 'large',
      contentWidth: 'wide',
      fileIcons: 'rounded',
      blurEffects: false,
    });
  });

  it('remembers the choice when the Studio port changes', () => {
    setAppearance({ themeMode: 'light' });
    window.localStorage.clear();

    expect(readStoredAppearance()?.themeMode).toBe('light');
  });

  it('migrates a legacy theme choice when no appearance record exists', () => {
    window.localStorage.clear();
    document.cookie = `${APPEARANCE_KEY}=; Max-Age=0; Path=/`;
    document.cookie = `${THEME_KEY}=light; Path=/`;

    expect(readStoredAppearance()?.themeMode).toBe('light');
  });

  it('keeps the desktop title bar in step with the resolved theme', () => {
    const setTitleBarTheme = vi.fn(async () => {});
    window.xuemint = {
      reveal: () => undefined,
      openExternal: () => undefined,
      setTitleBarTheme,
    };
    try {
      setTheme('light');
      expect(setTitleBarTheme).toHaveBeenCalledWith('light');
      expect(getAppearance().themeMode).toBe('light');
    } finally {
      delete window.xuemint;
    }
  });
});
