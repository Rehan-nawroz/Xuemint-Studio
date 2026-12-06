import { execFile } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectStore } from '@xuemint/core';
import { probeMedia } from '@xuemint/render';
import { parseProject } from '@xuemint/schema';
import { boot, call, createProject, stop, type Boot } from './helpers.js';

function makeClip(path: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      'ffmpeg',
      ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=64x36:r=5:d=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path],
      (error) => (error ? reject(error) : resolve()),
    );
  });
}

function covers(dir: string): string[] {
  return readdirSync(join(dir, '.xuemint')).filter((name) => /^cover-.+\.jpg$/.test(name));
}

let studio: Boot | undefined;

afterEach(async () => {
  if (studio !== undefined) await stop(studio);
  studio = undefined;
});

describe('project covers', () => {
  it('renders a 480 px cover and replaces it when the revision moves', async () => {
    studio = await boot();
    await createProject(studio, 'Trip');
    const dir = join(studio.root, 'trip');
    const clip = join(studio.root, 'clip.mp4');
    await makeClip(clip);
    // The Studio locks a project once it opens its store, so the direct writer goes first.
    const document = parseProject(JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')));
    const trackId = document.tracks.find((track) => track.kind === 'video')!.id;

    const first = await ProjectStore.open(dir, { probe: probeMedia });
    const asset = await first.importAsset(clip, { kind: 'user', name: 'test' });
    await first.apply({ ops: [{ op: 'clip.add', args: { trackId, assetId: asset.id, start: 0, duration: 2 } }] });
    await first.close();

    const cover = await call(studio, 'GET', 'api/projects/trip/cover');
    expect(cover.status).toBe(200);
    expect(cover.headers.get('content-type')).toBe('image/jpeg');
    const before = covers(dir);
    expect(before).toHaveLength(1);
    const probe = await probeMedia(join(dir, '.xuemint', before[0]!));
    expect(probe.width).toBe(480);

    const edit = await call(studio, 'POST', 'api/projects/trip/ops', {
      ops: [{ op: 'project.update', args: { name: 'Trip again' } }],
    });
    expect(edit.status).toBe(200);

    const refreshed = await call(studio, 'GET', 'api/projects/trip/cover');
    expect(refreshed.status).toBe(200);
    const after = covers(dir);
    expect(after).toHaveLength(1);
    expect(after[0]).not.toBe(before[0]);
  });
});
