import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { boot, call, createProject, stop, type Boot } from './helpers.js';

let target: Boot;

beforeEach(async () => {
  target = await boot();
});

afterEach(async () => {
  await stop(target);
});

async function writeRender(): Promise<void> {
  const out = join(target.root, 'trip', 'out');
  await mkdir(out, { recursive: true });
  await writeFile(join(out, 'film-1080p-1.mp4'), 'fake-mp4-bytes');
  await writeFile(join(out, 'poster.jpg'), 'fake-jpg-bytes');
  await writeFile(join(out, 'captions.srt'), '1\n00:00:00,000 --> 00:00:01,000\nHello share\n');
}

describe('share links', () => {
  it('creates a share link from the newest render and serves the page, player, film and captions without a token', async () => {
    await createProject(target);
    await writeRender();
    const created = await call(target, 'POST', 'api/projects/trip/share', {
      title: 'Trip cut',
      poster: 'out/poster.jpg',
      captions: 'out/captions.srt',
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      ok: true,
      title: 'Trip cut',
      video: 'out/film-1080p-1.mp4',
      poster: 'out/poster.jpg',
      captions: 'out/captions.srt',
    });
    const token = created.body.token as string;
    expect(token).toMatch(/^[a-f0-9]{32}$/);
    expect(created.body.url).toBe(`/share/${token}`);

    const page = await fetch(`${target.studio.url}share/${token}`);
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toContain('text/html');
    const html = await page.text();
    expect(html).toContain('<xuemint-player');
    expect(html).toContain(`src="/share/${token}/film"`);
    expect(html).toContain(`poster="/share/${token}/poster"`);
    expect(html).toContain(`captions="/share/${token}/captions.vtt"`);
    expect(html).toContain(`<script src="/share/${token}/player.js"></script>`);
    expect(html).toContain('Trip cut');

    const player = await fetch(`${target.studio.url}share/${token}/player.js`);
    expect(player.status).toBe(200);
    expect(player.headers.get('content-type')).toContain('javascript');
    expect(await player.text()).toContain("customElements.define('xuemint-player'");

    const film = await fetch(`${target.studio.url}share/${token}/film`);
    expect(film.status).toBe(200);
    expect(film.headers.get('content-type')).toBe('video/mp4');
    expect(await film.text()).toBe('fake-mp4-bytes');
    const ranged = await fetch(`${target.studio.url}share/${token}/film`, { headers: { range: 'bytes=0-3' } });
    expect(ranged.status).toBe(206);
    expect(await ranged.text()).toBe('fake');

    const poster = await fetch(`${target.studio.url}share/${token}/poster`);
    expect(poster.status).toBe(200);
    expect(poster.headers.get('content-type')).toBe('image/jpeg');

    const captions = await fetch(`${target.studio.url}share/${token}/captions.vtt`);
    expect(captions.status).toBe(200);
    expect(captions.headers.get('content-type')).toContain('text/vtt');
    const vtt = await captions.text();
    expect(vtt).toContain('WEBVTT');
    expect(vtt).toContain('Hello share');

    const listed = await call(target, 'GET', 'api/projects/trip/shares');
    expect(listed.status).toBe(200);
    expect(listed.body.shares.map((share: { token: string }) => share.token)).toContain(token);

    const removed = await call(target, 'DELETE', `api/shares/${token}`);
    expect(removed.status).toBe(200);
    const gone = await fetch(`${target.studio.url}share/${token}`);
    expect(gone.status).toBe(404);
  });

  it('refuses a share without a render and paths outside the project', async () => {
    await createProject(target);
    const noRender = await call(target, 'POST', 'api/projects/trip/share', {});
    expect(noRender.status).toBe(400);
    expect(noRender.body.error.message).toContain('No rendered film');

    await writeRender();
    const outside = await call(target, 'POST', 'api/projects/trip/share', { video: '../escape.mp4' });
    expect(outside.status).toBe(400);
    expect(outside.body.error.message).toContain('inside the project folder');

    const missing = await call(target, 'POST', 'api/projects/trip/share', { video: 'out/nope.mp4' });
    expect(missing.status).toBe(400);
    expect(missing.body.error.message).toContain('does not exist');

    const badToken = await fetch(`${target.studio.url}share/not-a-token`);
    expect(badToken.status).toBe(404);
  });
});
