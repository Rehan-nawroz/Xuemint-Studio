import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { probeMedia } from '@xuemint/render';
import { renderComposition, renderStills, resolveBrowserExecutable } from '../src/render.js';
import { scaffold, writeComposition } from '../src/scaffold.js';

/**
 * The proof that the feature works: a composition is bundled, driven through a real browser, and
 * comes out as an mp4 whose length and size match what the manifest promised.
 */

let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'xuemint-motion-render-'));
  await scaffold(dir);
  /* The shipped title scene, shrunk to a preview size so the render stays quick. */
  const title = await readFile(join(dir, 'src', 'scenes', 'Title.tsx'), 'utf8');
  await writeComposition(dir, {
    id: 'title',
    code: title,
    width: 320,
    height: 180,
    fps: 10,
    durationInFrames: 12,
  });
}, 60_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('renderComposition', () => {
  it('renders the starter scene to a real mp4 of the length the manifest promised', async () => {
    const result = await renderComposition(dir, { composition: 'title' });

    expect(result).toMatchObject({ composition: 'title', width: 320, height: 180, fps: 10, frames: 12, duration: 1.2 });

    const { size } = await stat(result.outPath);
    expect(size).toBeGreaterThan(1000);

    const probe = await probeMedia(result.outPath);
    expect(probe.kind).toBe('video');
    expect(probe.width).toBe(320);
    expect(probe.height).toBe(180);
    expect(probe.duration ?? 0).toBeGreaterThan(1);
  }, 180_000);

  it('rewrites the root from the manifest first, so a stale root cannot win', async () => {
    const root = join(dir, 'src', 'Root.tsx');
    await (await import('node:fs/promises')).writeFile(root, 'export const RemotionRoot = () => null;', 'utf8');

    await renderComposition(dir, { composition: 'title' });

    expect(await readFile(root, 'utf8')).toContain('id="title"');
  }, 180_000);

  it('reports the actual output size when a scale factor is given, next to the composition size', async () => {
    const result = await renderComposition(dir, { composition: 'title', scale: 0.5 });

    expect(result).toMatchObject({ width: 160, height: 90, compositionWidth: 320, compositionHeight: 180, scale: 0.5 });
    const probe = await probeMedia(result.outPath);
    expect(probe.width).toBe(160);
    expect(probe.height).toBe(90);
  }, 180_000);

  it('names the ids it can render when the one asked for is not there', async () => {
    await expect(renderComposition(dir, { composition: 'nope' })).rejects.toMatchObject({
      code: 'INVALID_ARGS',
      message: expect.stringContaining('title'),
    });
  });
});

describe('renderStills', () => {
  it('renders selected frames and timestamps to images at the scaled output size without rendering the film', async () => {
    const result = await renderStills(dir, { composition: 'title', frames: [0], times: [0.5, 1.1], format: 'png', scale: 0.5 });

    expect(result).toMatchObject({ composition: 'title', format: 'png', width: 160, height: 90, scale: 0.5 });
    /* 0 (from frames), 5 and 11 (from times) — one still per distinct frame, sorted. */
    expect(result.stills.map((still) => still.frame)).toEqual([0, 5, 11]);
    for (const still of result.stills) {
      expect(still).toMatchObject({ width: 160, height: 90 });
      const info = await stat(still.outPath);
      expect(info.size).toBeGreaterThan(200);
    }
    const probe = await probeMedia(result.stills[0]!.outPath);
    expect(probe.width).toBe(160);
    expect(probe.height).toBe(90);
  }, 180_000);

  it('refuses a frame outside the composition and a request with no frames', async () => {
    await expect(renderStills(dir, { composition: 'title', frames: [999] })).rejects.toThrow(/outside composition/);
    await expect(renderStills(dir, { composition: 'title' })).rejects.toThrow(/Pass frames/);
  });
});

describe('resolveBrowserExecutable', () => {
  it('uses the browser the environment named', () => {
    const found = resolveBrowserExecutable({ XUEMINT_BROWSER: 'C:/Chrome/chrome.exe' }, 'win32', (path) => path === 'C:/Chrome/chrome.exe');
    expect(found).toBe('C:/Chrome/chrome.exe');
  });

  it('ignores an override that is not actually there', () => {
    const found = resolveBrowserExecutable({ XUEMINT_BROWSER: 'C:/missing/chrome.exe', PROGRAMFILES: 'C:/Program Files' }, 'win32', () => false);
    expect(found).toBeUndefined();
  });

  it('falls back to a browser already installed on the machine', () => {
    const found = resolveBrowserExecutable({ PROGRAMFILES: 'C:/Program Files' }, 'win32', (path) => path.endsWith('chrome.exe'));
    expect(found).toBe(join('C:/Program Files', 'Google\\Chrome\\Application\\chrome.exe'));
  });

  it('returns nothing when there is none, and lets Remotion fetch its own', () => {
    expect(resolveBrowserExecutable({}, 'linux', () => false)).toBeUndefined();
  });
});