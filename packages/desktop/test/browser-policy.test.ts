import { describe, expect, it } from 'vitest';
import { browserTitle, clampBrowserBounds, isBrowserUrl, normalizeBrowserUrl } from '../src/browser/policy.js';

describe('browser URL policy', () => {
  it('adds https to a bare host and keeps an explicit web address', () => {
    expect(normalizeBrowserUrl('example.com/reference')).toBe('https://example.com/reference');
    expect(normalizeBrowserUrl(' http://example.com/a?b=1 ')).toBe('http://example.com/a?b=1');
  });

  it('refuses local, script, data and custom schemes', () => {
    for (const url of ['file:///C:/secret.txt', 'javascript:alert(1)', 'data:text/html,hi', 'mintdit://open', 'about:blank']) {
      expect(normalizeBrowserUrl(url)).toBeNull();
      expect(isBrowserUrl(url)).toBe(false);
    }
  });

  it('refuses credentials, empty hosts and oversized addresses', () => {
    expect(normalizeBrowserUrl('https://user:pass@example.com')).toBeNull();
    expect(normalizeBrowserUrl('https://')).toBeNull();
    expect(normalizeBrowserUrl('https://example.com/' + 'a'.repeat(2050))).toBeNull();
  });

  it('normalizes page titles for the tab strip', () => {
    expect(browserTitle('  A   reference  ')).toBe('A reference');
    expect(browserTitle('')).toBe('New tab');
    expect(browserTitle('x'.repeat(200))).toHaveLength(160);
  });
});

describe('browser bounds', () => {
  it('clamps a view to the visible rectangle', () => {
    expect(clampBrowserBounds({ x: -20, y: 300, width: 500, height: 400 }, { width: 320, height: 500 })).toEqual({
      x: 0,
      y: 300,
      width: 320,
      height: 200,
    });
  });

  it('keeps a sane minimum and rejects unusable rectangles', () => {
    expect(clampBrowserBounds({ x: 319, y: 499, width: 1, height: 1 }, { width: 320, height: 500 })).toEqual({
      x: 319,
      y: 499,
      width: 1,
      height: 1,
    });
    expect(clampBrowserBounds({ x: 0, y: 0, width: 0, height: 0 }, { width: 320, height: 500 })).toBeNull();
    expect(clampBrowserBounds({ x: Number.NaN, y: 0, width: 10, height: 10 }, { width: 100, height: 100 })).toBeNull();
  });
});
