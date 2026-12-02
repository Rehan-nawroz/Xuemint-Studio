import { describe, expect, it } from 'vitest';
import { faviconDataUrl, MAX_FAVICON_BYTES } from '../src/browser/favicon.js';

function bytes(...values: number[]): Uint8Array {
  return Uint8Array.from(values);
}

describe('browser favicons', () => {
  it('turns a raster image into a data URL', () => {
    const png = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3);
    expect(faviconDataUrl(png)).toBe(`data:image/png;base64,${Buffer.from(png).toString('base64')}`);

    const ico = bytes(0x00, 0x00, 0x01, 0x00, 1, 2, 3, 4);
    expect(faviconDataUrl(ico)).toMatch(/^data:image\/x-icon;base64,/);
  });

  it('refuses vectors, markup and empty payloads', () => {
    expect(faviconDataUrl(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull();
    expect(faviconDataUrl(new TextEncoder().encode('<!doctype html><script>alert(1)</script>'))).toBeNull();
    expect(faviconDataUrl(bytes(0x89, 0x50))).toBeNull();
  });

  it('caps the icon size', () => {
    const huge = new Uint8Array(MAX_FAVICON_BYTES + 1);
    huge.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(faviconDataUrl(huge)).toBeNull();
  });
});
