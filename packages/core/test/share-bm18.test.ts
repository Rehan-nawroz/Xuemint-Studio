import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PLAYER_SCRIPT, findLatestRender, renderPublishIndex, renderSharePage, shareToken } from '../src/index.js';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint-share-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('BM18 share page and player script', () => {
  it('renders a share page with the player element, poster, captions and download link', () => {
    const html = renderSharePage({
      title: 'Trip <2026>',
      video: 'out/film.mp4',
      poster: 'out/poster.jpg',
      captions: 'captions.vtt',
      note: 'Shared 2026-12-28',
    });
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('<title>Trip &lt;2026&gt;</title>');
    expect(html).toContain('<xuemint-player src="out/film.mp4" poster="out/poster.jpg" captions="captions.vtt" controls></xuemint-player>');
    expect(html).toContain('href="out/film.mp4" download');
    expect(html).toContain('Shared 2026-12-28');
    expect(html).toContain("customElements.define('xuemint-player'");
    expect(html).not.toContain('<script src=');
  });

  it('renders a publish index that loads player.js externally', () => {
    const html = renderPublishIndex({ title: 'Film', video: 'film.mp4', poster: 'poster.jpg', captions: 'captions.vtt' });
    expect(html).toContain('<script src="player.js"></script>');
    expect(html).not.toContain('customElements.define');
    expect(html).toContain('<xuemint-player src="film.mp4" poster="poster.jpg" captions="captions.vtt" controls></xuemint-player>');
    expect(html).toContain('href="film.mp4" download');
  });

  it('ships a player script with the web component contract', () => {
    expect(PLAYER_SCRIPT).toContain("customElements.define('xuemint-player'");
    expect(PLAYER_SCRIPT).toContain("observedAttributes");
    expect(PLAYER_SCRIPT).toContain("'src', 'poster', 'captions', 'autoplay', 'loop', 'muted', 'controls'");
    expect(PLAYER_SCRIPT).toContain('attachShadow');
    expect(PLAYER_SCRIPT).toContain('requestFullscreen');
    expect(PLAYER_SCRIPT).toContain('seek(seconds)');
    expect(PLAYER_SCRIPT).not.toContain('</script>');
  });

  it('finds the newest rendered film in out/ and ignores other files', async () => {
    expect(await findLatestRender(root)).toBeNull();
    await mkdir(join(root, 'out'), { recursive: true });
    await writeFile(join(root, 'out', 'notes.txt'), 'x');
    await writeFile(join(root, 'out', 'old.mp4'), 'old');
    await new Promise((resolve) => setTimeout(resolve, 20));
    await writeFile(join(root, 'out', 'new.webm'), 'new');
    expect(await findLatestRender(root)).toBe(join(root, 'out', 'new.webm'));
  });

  it('normalises share tokens to lowercase hex', () => {
    expect(shareToken('ABCDEF0123456789abcdef0123456789')).toBe('abcdef0123456789abcdef0123456789');
    expect(shareToken('zz-11-AA')).toBe('11aa');
  });
});
