import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { probeMedia } from '@xuemint/render';
import { parseRange } from '../src/media/serve.js';
import { peaks } from '../src/media/peaks.js';
import { boot, call, createProject, stop, type Boot } from './helpers.js';
import { makeClip } from './media-fixtures.js';

let studio: Boot;

afterEach(async () => {
  if (studio !== undefined) await stop(studio);
});

describe('peaks', () => {
  it('reduces samples to bucket maxima', () => {
    expect(peaks(Int16Array.from([0, 5, -9, 2, 1, 7, 3, 4]), 2)).toEqual([9, 7]);
  });

  it('never returns more buckets than samples', () => {
    expect(peaks(Int16Array.from([1, 2, 3, 4]), 8)).toEqual([1, 2, 3, 4]);
  });
});

describe('ranges', () => {
  it('parses a closed range and rejects one past the end', () => {
    expect(parseRange(1000, 'bytes=0-99')).toEqual({ start: 0, end: 99 });
    expect(parseRange(1000, 'bytes=900-')).toEqual({ start: 900, end: 999 });
    expect(() => parseRange(1000, 'bytes=2000-')).toThrow(/range/i);
  });
});

describe('media routes', () => {
  it('serves 206 for a range and 416 for one past the end', async () => {
    studio = await boot();
    await createProject(studio, 'Trip');
    const video = join(await mkdtemp(join(tmpdir(), 'xuemint media ')), 'clip.mp4');
    await makeClip(video, 'video');
    const upload = await fetch(`${studio.studio.url}api/projects/trip/assets?name=clip.mp4`, {
      method: 'PUT',
      headers: { cookie: studio.cookie, 'x-xuemint-studio': '1', 'content-type': 'application/octet-stream' },
      body: await readFile(video),
    });
    expect(upload.status).toBe(201);
    const id = ((await upload.json()) as { asset: { id: string } }).asset.id;
    const ranged = await fetch(`${studio.studio.url}api/projects/trip/media/${id}`, {
      headers: { cookie: studio.cookie, range: 'bytes=0-99' },
    });
    expect(ranged.status).toBe(206);
    expect(ranged.headers.get('content-range')).toMatch(/^bytes 0-99\/\d+$/);
    expect((await ranged.arrayBuffer()).byteLength).toBe(100);
    expect((await call(studio, 'GET', `api/projects/trip/media/${id}`, undefined, { range: 'bytes=99999999-' })).status).toBe(416);
  });

  it('stays up when a player aborts a stream mid-body', async () => {
    studio = await boot();
    await createProject(studio, 'Trip');
    const video = join(await mkdtemp(join(tmpdir(), 'xuemint media ')), 'clip.mp4');
    await makeClip(video, 'video');
    const upload = await fetch(`${studio.studio.url}api/projects/trip/assets?name=clip.mp4`, {
      method: 'PUT',
      headers: { cookie: studio.cookie, 'x-xuemint-studio': '1', 'content-type': 'application/octet-stream' },
      body: await readFile(video),
    });
    const id = ((await upload.json()) as { asset: { id: string } }).asset.id;
    await new Promise<void>((resolve) => {
      const req = request(`${studio.studio.url}api/projects/trip/media/${id}`, {
        headers: { cookie: studio.cookie, range: 'bytes=0-' },
      });
      req.on('response', (res) => {
        res.once('data', () => {
          req.destroy();
          resolve();
        });
      });
      req.on('error', () => resolve());
      req.end();
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect((await call(studio, 'GET', 'api/health')).status).toBe(200);
    expect((await call(studio, 'GET', `api/projects/trip/media/${id}`, undefined, { range: 'bytes=0-9' })).status).toBe(206);
  });

  it('makes a 320 px thumbnail and a waveform', async () => {
    studio = await boot();
    await createProject(studio, 'Trip');
    const video = join(await mkdtemp(join(tmpdir(), 'xuemint media ')), 'clip.mp4');
    await makeClip(video, 'video');
    const upload = await fetch(`${studio.studio.url}api/projects/trip/assets?name=clip.mp4`, {
      method: 'PUT',
      headers: { cookie: studio.cookie, 'x-xuemint-studio': '1', 'content-type': 'application/octet-stream' },
      body: await readFile(video),
    });
    const id = ((await upload.json()) as { asset: { id: string } }).asset.id;
    const thumb = await call(studio, 'GET', `api/projects/trip/assets/${id}/thumb`);
    expect(thumb.status).toBe(200);
    expect(thumb.headers.get('content-type')).toBe('image/jpeg');
    const file = join(studio.root, 'trip', '.xuemint', `thumb-${id}.jpg`);
    expect((await probeMedia(file)).width).toBe(320);
    const wave = await call(studio, 'GET', `api/projects/trip/assets/${id}/peaks?buckets=16`);
    expect(wave.status).toBe(200);
    expect(wave.body.peaks.length).toBeLessThanOrEqual(16);
  }, 60_000);
});
