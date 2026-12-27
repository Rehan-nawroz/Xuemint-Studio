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
  root = await mkdtemp(join(tmpdir(), 'xuemint audio '));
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

describe('audio analysis route', () => {
  it('analyses a sound asset, stores the analysis and lets an audio link read it', async () => {
    studio = await boot();
    await createProject(studio, 'Trip');
    const tone = join(root, 'tone.mp3');
    await makeClip(tone, 'audio');
    const uploaded = await upload(studio, 'api/projects/trip/assets?name=tone.mp3', tone);
    expect(uploaded.status).toBe(201);
    const assetId = uploaded.body.asset.id as string;

    const analyzed = await call(studio, 'POST', 'api/projects/trip/audio/analyze', { assetId });
    expect(analyzed.status).toBe(200);
    expect(analyzed.body.project.revision).toBe(2);
    expect(analyzed.body.project.audio).toHaveLength(1);
    const entry = analyzed.body.project.audio[0];
    expect(entry.assetId).toBe(assetId);
    expect(entry.bpm).toBeNull();
    expect(entry.beats).toEqual([]);
    expect(entry.energy.start).toBe(0);
    expect(entry.energy.hop).toBe(0.05);
    expect(entry.energy.values).toHaveLength(20);
    expect(Math.max(...entry.energy.values)).toBe(1);
    expect(analyzed.body.history[0].ops.map((op: { op: string }) => op.op)).toEqual(['audio.analyze']);

    const read = await call(studio, 'GET', 'api/projects/trip');
    const videoTrack = read.body.project.tracks.find((track: { kind: string }) => track.kind === 'video').id as string;
    const audioTrack = read.body.project.tracks.find((track: { kind: string }) => track.kind === 'audio').id as string;
    const clip = await call(studio, 'POST', 'api/projects/trip/ops', {
      ops: [
        { op: 'clip.add', args: { id: 'clp_music', trackId: audioTrack, assetId, start: 0, duration: 1 } },
        { op: 'clip.add', args: { id: 'clp_null', trackId: videoTrack, nullObject: true, start: 0, duration: 1 } },
        {
          op: 'link.add',
          args: {
            id: 'lnk_energy',
            target: { kind: 'clip', clipId: 'clp_null', property: 'opacity' },
            source: { kind: 'audio', clipId: 'clp_music', feature: 'energy' },
          },
        },
      ],
    });
    expect(clip.status).toBe(200);
    expect(clip.body.project.links).toHaveLength(1);
    expect(clip.body.project.links[0].source).toMatchObject({ kind: 'audio', clipId: 'clp_music', feature: 'energy' });
  });

  it('refuses a missing body, an unknown asset and a silent video', async () => {
    studio = await boot();
    await createProject(studio, 'Trip');
    const missingBody = await call(studio, 'POST', 'api/projects/trip/audio/analyze', {});
    expect(missingBody.status).toBe(400);
    expect(missingBody.body.error.code).toBe('INVALID_ARGS');
    const unknown = await call(studio, 'POST', 'api/projects/trip/audio/analyze', { assetId: 'ast_missing' });
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe('ASSET_NOT_FOUND');
    const video = join(root, 'silent.mp4');
    await makeClip(video, 'video');
    const uploaded = await upload(studio, 'api/projects/trip/assets?name=silent.mp4', video);
    expect(uploaded.status).toBe(201);
    const silent = await call(studio, 'POST', 'api/projects/trip/audio/analyze', { assetId: uploaded.body.asset.id });
    expect(silent.status).toBe(400);
    expect(silent.body.error.message).toContain('has no sound to analyse');
    const read = await call(studio, 'GET', 'api/projects/trip');
    expect(read.body.project.audio).toEqual([]);
  });
});
