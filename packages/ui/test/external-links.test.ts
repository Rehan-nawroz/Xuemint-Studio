// @vitest-environment jsdom
import './setup.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APPEARANCE_KEY, DEFAULT_APPEARANCE, THEME_KEY, setAppearance } from '../src/app/theme.js';
import { openExternalLink } from '../src/app/external-links.js';
import type { BrowserBridge, BrowserSnapshot } from '../src/bridge.js';

function snapshot(activeTabId: string | null): BrowserSnapshot {
  return {
    tabs: activeTabId === null ? [] : [{ id: activeTabId, url: 'https://example.com', title: 'Example', loading: false, canGoBack: false, canGoForward: false, favicon: null, error: null }],
    activeTabId,
    visible: false,
  };
}

beforeEach(() => {
  setAppearance(DEFAULT_APPEARANCE);
  window.localStorage.clear();
  document.cookie = `${APPEARANCE_KEY}=; Max-Age=0; Path=/`;
  document.cookie = `${THEME_KEY}=; Max-Age=0; Path=/`;
});

afterEach(() => {
  document.querySelector('[data-automation-id="studio-editor"]')?.remove();
  delete window.xuemint;
});

describe('external links', () => {
  it('opens plugin links in the built-in browser when enabled in the editor', async () => {
    const editor = document.createElement('div');
    editor.dataset.automationId = 'studio-editor';
    document.body.append(editor);
    const navigate = vi.fn(async () => null);
    const create = vi.fn(async () => 'tab-2');
    const openExternal = vi.fn(async () => undefined);
    const browser = {
      state: async () => snapshot('tab-1'),
      create,
      navigate,
      close: async () => undefined,
      select: async () => undefined,
      back: async () => undefined,
      forward: async () => undefined,
      reload: async () => undefined,
      stop: async () => undefined,
      setBounds: async () => undefined,
      setVisible: async () => undefined,
      capture: async () => null,
      clearData: async () => undefined,
      onEvent: () => () => undefined,
    } satisfies BrowserBridge;
    window.xuemint = { reveal: () => undefined, openExternal, browser };
    setAppearance({ builtinBrowser: true });
    const shown = vi.fn();
    window.addEventListener('xuemint:show-browser', shown);

    await openExternalLink('https://plugins.example/readme');

    expect(navigate).toHaveBeenCalledWith('tab-1', 'https://plugins.example/readme');
    expect(openExternal).not.toHaveBeenCalled();
    expect(shown).toHaveBeenCalledTimes(1);
    window.removeEventListener('xuemint:show-browser', shown);
  });

  it('creates a built-in tab when the browser has none', async () => {
    const editor = document.createElement('div');
    editor.dataset.automationId = 'studio-editor';
    document.body.append(editor);
    const create = vi.fn(async () => 'tab-2');
    const navigate = vi.fn(async () => null);
    window.xuemint = {
      reveal: () => undefined,
      openExternal: async () => undefined,
      browser: {
        state: async () => snapshot(null),
        create,
        navigate,
        close: async () => undefined,
        select: async () => undefined,
        back: async () => undefined,
        forward: async () => undefined,
        reload: async () => undefined,
        stop: async () => undefined,
        setBounds: async () => undefined,
        setVisible: async () => undefined,
        capture: async () => null,
        clearData: async () => undefined,
        onEvent: () => () => undefined,
      },
    };
    setAppearance({ builtinBrowser: true });

    await openExternalLink('https://plugins.example/readme');

    expect(create).toHaveBeenCalledWith('https://plugins.example/readme');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('uses the system browser when the preference is off', async () => {
    const editor = document.createElement('div');
    editor.dataset.automationId = 'studio-editor';
    document.body.append(editor);
    const openExternal = vi.fn(async () => undefined);
    const navigate = vi.fn(async () => null);
    window.xuemint = {
      reveal: () => undefined,
      openExternal,
      browser: {
        state: async () => snapshot('tab-1'),
        create: async () => 'tab-2',
        navigate,
        close: async () => undefined,
        select: async () => undefined,
        back: async () => undefined,
        forward: async () => undefined,
        reload: async () => undefined,
        stop: async () => undefined,
        setBounds: async () => undefined,
        setVisible: async () => undefined,
        capture: async () => null,
        clearData: async () => undefined,
        onEvent: () => () => undefined,
      },
    };
    setAppearance({ builtinBrowser: false });

    await openExternalLink('https://plugins.example/readme');

    expect(openExternal).toHaveBeenCalledWith('https://plugins.example/readme');
    expect(navigate).not.toHaveBeenCalled();
  });
});
