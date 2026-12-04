import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { STICKER_IDS, stickerPng } from '../src/sticker-art.js';
import { boot, call, createProject, stop, type Boot } from './helpers.js';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function ihdrSize(png: Buffer): [number, number] {
  return [png.readUInt32BE(16), png.readUInt32BE(20)];
}

describe('sticker art', () => {
  it(
    'draws every catalog sticker as a square png',
    () => {
      for (const id of STICKER_IDS) {
        const png = stickerPng(id);
        expect(png, id).not.toBeNull();
        expect(png!.subarray(0, 8)).toEqual(PNG_MAGIC);
        expect(ihdrSize(png!)).toEqual([512, 512]);
        expect(png!.length).toBeGreaterThan(200);
      }
    },
    20_000,
  );

  it('is deterministic and actually paints the shape', () => {
    const a = stickerPng('sticker-star')!;
    const b = stickerPng('sticker-star')!;
    expect(a.equals(b)).toBe(true);
    // A star is more than a flat square: the pixels vary across the canvas.
    const seen = new Set<number>();
    for (let at = 82; at < a.length - 12; at += 4 * 97) seen.add(a.readUInt32BE(at));
    expect(seen.size).toBeGreaterThan(2);
  }, 20_000);

  it('refuses unknown names instead of guessing', () => {
    expect(stickerPng('sticker-nope')).toBeNull();
    expect(stickerPng('..')).toBeNull();
  });
});

describe('sticker routes', () => {
  let studio: Boot;

  beforeEach(async () => {
    studio = await boot();
    await createProject(studio, 'Trip');
  });

  afterEach(async () => {
    await stop(studio);
  });

  it('serves the art as png bytes', async () => {
    const response = await fetch(`${studio.studio.url}api/stickers/sticker-heart.png`, {
      headers: { cookie: studio.cookie },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    const bytes = Buffer.from(await response.arrayBuffer());
    expect(bytes.subarray(0, 8)).toEqual(PNG_MAGIC);
    expect(ihdrSize(bytes)).toEqual([512, 512]);
  });

  it('imports a sticker into the project as an image asset', async () => {
    const response = await call(studio, 'POST', 'api/projects/trip/stickers/sticker-star');
    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({ asset: { kind: 'image' } });
    expect((response.body as { asset: { path: string } }).asset.path).toMatch(/^assets\//);
  });

  it('reports unknown stickers instead of failing quietly', async () => {
    const response = await call(studio, 'GET', 'api/stickers/sticker-nope');
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.text).toContain('sticker-nope');
  });
});