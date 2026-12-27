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
  root = await mkdtemp(join(tmpdir(), 'xuemint stabilize '));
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
        res.on('data', (chunk: string) => {
          body += chunk;
        });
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

describe('stabilize route (A37)', () => {
  it('solves a correction path, stores it on the clip and removes it', async () => {
    studio = await boot();
    await createProject(studio, 'Trip');
    const { clipId } = await placeVideo(studio, 'clip.mp4');
    const solved = await call(studio, 'POST', 'api/projects/trip/stabilize', {
      clipId,
      smoothness: 0.5,
      crop: 0.1,
      method: 'position',
    });
    expect(solved.status).toBe(200);
    expect(solved.body.stabilize.smoothness).toBe(0.5);
    expect(solved.body.stabilize.crop).toBe(0.1);
    expect(solved.body.stabilize.method).toBe('position');
    expect(solved.body.stabilize.path.length).toBeGreaterThanOrEqual(5);
    expect(solved.body.stabilize.path.every((sample: { scale: number }) => sample.scale > 1.2)).toBe(true);
    const clip = solved.body.project.tracks[0].clips[0];
    expect(clip.stabilize.path.length).toBe(solved.body.stabilize.path.length);
    expect(solved.body.history[0].ops.map((op: { op: string }) => op.op)).toEqual(['stabilize.set']);
    const revision = solved.body.project.revision as number;

    const dry = await call(studio, 'POST', 'api/projects/trip/stabilize', { clipId, crop: 0.2, store: false });
    expect(dry.status).toBe(200);
    expect(dry.body.stabilize.crop).toBe(0.2);
    expect(dry.body.stabilize.path.length).toBeGreaterThanOrEqual(5);
    expect(dry.body.project.revision).toBe(revision);

    const removed = await call(studio, 'POST', 'api/projects/trip/ops', {
      ops: [{ op: 'stabilize.remove', args: { clipId } }],
    });
    expect(removed.status).toBe(200);
    expect(removed.body.project.tracks[0].clips[0].stabilize).toBeNull();
  });

  it('refuses a missing clip, a bad body and a clip without media', async () => {
    studio = await boot();
    await createProject(studio, 'Trip');
    const { clipId } = await placeVideo(studio, 'clip.mp4');
    const missingBody = await call(studio, 'POST', 'api/projects/trip/stabilize', {});
    expect(missingBody.status).toBe(400);
    expect(missingBody.body.error.code).toBe('INVALID_ARGS');
    const unknown = await call(studio, 'POST', 'api/projects/trip/stabilize', { clipId: 'clp_none' });
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe('CLIP_NOT_FOUND');
    const badMethod = await call(studio, 'POST', 'api/projects/trip/stabilize', { clipId, method: 'warp' });
    expect(badMethod.status).toBe(400);
    expect(badMethod.body.error.code).toBe('INVALID_ARGS');
    const read = await call(studio, 'GET', 'api/projects/trip');
    const trackId = read.body.project.tracks[0].id as string;
    const text = await call(studio, 'POST', 'api/projects/trip/ops', {
      ops: [{ op: 'clip.add', args: { trackId, start: 0, duration: 1, text: { value: 'hi' } } }],
    });
    expect(text.status).toBe(200);
    const textClipId = text.body.project.tracks[0].clips.find((candidate: { text: unknown }) => candidate.text !== null).id as string;
    const refused = await call(studio, 'POST', 'api/projects/trip/stabilize', { clipId: textClipId });
    expect(refused.status).toBe(400);
    expect(refused.body.error.code).toBe('INVALID_ARGS');
  });
});
