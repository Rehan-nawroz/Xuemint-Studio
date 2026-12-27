import { createReadStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { boot, call, createProject, stop, type Boot } from './helpers.js';
import { makeClip } from './media-fixtures.js';

let studio: Boot;
let root: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint track '));
});

afterEach(async () => {
  if (studio !== undefined) await stop(studio);
});

function upload(target: Boot, path: string, file: string): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const req = request(
      `${target.studio.url}${path}`,
      {
        method: 'PUT',
        headers: {
          cookie: target.cookie,
          'x-xuemint-studio': '1',
          'content-type': 'application/octet-stream',
          'transfer-encoding': 'chunked',
        },
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => { body += chunk; });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: body === '' ? null : JSON.parse(body) }));
      },
    );
    req.on('error', reject);
    createReadStream(file).pipe(req);
  });
}

async function placeVideo(target: Boot, name: string): Promise<{ clipId: string; assetId: string }> {
  const file = join(root, name);
  await makeClip(file, 'video');
  const uploaded = await upload(target, `api/projects/trip/assets?name=${name}`, file);
  expect(uploaded.status).toBe(201);
  const assetId = uploaded.body.asset.id as string;
  const read = await call(target, 'GET', 'api/projects/trip');
  const trackId = read.body.project.tracks[0].id as string;
  const placed = await call(target, 'POST', 'api/projects/trip/ops', {
    ops: [{ op: 'clip.add', args: { trackId, assetId, start: 0, duration: 1 } }],
  });
  expect(placed.status).toBe(200);
  const clip = placed.body.project.tracks[0].clips[0];
  return { clipId: clip.id as string, assetId };
}

describe('track route (A36)', () => {
  it('tracks a clip, stores the motion track and bakes keyframes when asked', async () => {
    studio = await boot();
    await createProject(studio, 'Trip');
    const { clipId } = await placeVideo(studio, 'clip.mp4');
    const tracked = await call(studio, 'POST', 'api/projects/trip/track', {
      clipId,
      kind: 'point',
      region: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
    });
    expect(tracked.status).toBe(200);
    expect(tracked.body.track.id).toMatch(/^mtr_/);
    expect(tracked.body.track.kind).toBe('point');
    expect(tracked.body.track.samples.length).toBeGreaterThanOrEqual(5);
    expect(tracked.body.project.motionTracks).toHaveLength(1);
    expect(tracked.body.history[0].ops.map((op: { op: string }) => op.op)).toEqual(['motionTrack.add']);
    const revision = tracked.body.project.revision as number;

    const baked = await call(studio, 'POST', 'api/projects/trip/track', {
      clipId,
      kind: 'planar',
      region: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
      apply: 'position',
      name: 'Box',
    });
    expect(baked.status).toBe(200);
    expect(baked.body.project.revision).toBe(revision + 1);
    expect(baked.body.project.motionTracks).toHaveLength(2);
    expect(baked.body.track.name).toBe('Box');
    expect(baked.body.history[0].ops.map((op: { op: string }) => op.op)).toEqual(['motionTrack.add', 'motionTrack.apply']);
    const clip = baked.body.project.tracks[0].clips[0];
    expect(clip.keyframes.x.length).toBeGreaterThanOrEqual(2);
    expect(clip.keyframes.y.length).toBeGreaterThanOrEqual(2);

    const dry = await call(studio, 'POST', 'api/projects/trip/track', {
      clipId,
      kind: 'point',
      region: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
      store: false,
    });
    expect(dry.status).toBe(200);
    expect(dry.body.track).toBeNull();
    expect(dry.body.project.revision).toBe(revision + 1);
  });

  it('refuses a missing clip, a bad body and apply without store', async () => {
    studio = await boot();
    await createProject(studio, 'Trip');
    const { clipId } = await placeVideo(studio, 'clip.mp4');
    const missingBody = await call(studio, 'POST', 'api/projects/trip/track', {});
    expect(missingBody.status).toBe(400);
    expect(missingBody.body.error.code).toBe('INVALID_ARGS');
    const unknown = await call(studio, 'POST', 'api/projects/trip/track', { clipId: 'clp_none', kind: 'point' });
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe('CLIP_NOT_FOUND');
    const badApply = await call(studio, 'POST', 'api/projects/trip/track', { clipId, kind: 'point', store: false, apply: 'x' });
    expect(badApply.status).toBe(400);
    expect(badApply.body.error.code).toBe('INVALID_ARGS');
    const read = await call(studio, 'GET', 'api/projects/trip');
    expect(read.body.project.motionTracks).toEqual([]);
  });
});
