import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { resolveFfmpeg } from '@xuemint/render';
import { boot, call, stop, type Boot } from './helpers.js';

let studio: Boot;
let root: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint subject '));
});

afterEach(async () => {
  if (studio !== undefined) await stop(studio);
});

function run(bin: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let error = '';
    child.stderr.on('data', (chunk: Buffer) => {
      error += chunk.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(error))));
  });
}

async function makeSubjectClip(path: string): Promise<void> {
  const { ffmpeg } = await resolveFfmpeg();
  await run(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=0x202020:s=320x180:r=10:d=1',
    '-f', 'lavfi', '-i', 'color=c=red:s=40x40:r=10:d=1',
    '-filter_complex', "[0:v][1:v]overlay=x='60+80*t':y='70':shortest=1",
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path,
  ]);
}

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
  await makeSubjectClip(file);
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

describe('subject route (A38)', () => {
  it('isolates a subject, stores the outline on the clip and removes it', async () => {
    studio = await boot();
    await call(studio, 'POST', 'api/projects', { name: 'Trip', width: 640, height: 360, fps: 30 });
    const { clipId } = await placeVideo(studio, 'clip.mp4');
    const solved = await call(studio, 'POST', 'api/projects/trip/subject', {
      clipId,
      seed: { x: 0.5, y: 0.5 },
      points: 12,
    });
    expect(solved.status).toBe(200);
    expect(solved.body.subject.mode).toBe('show');
    expect(solved.body.subject.points).toBe(12);
    expect(solved.body.subject.sampleCount).toBeGreaterThanOrEqual(5);
    expect(solved.body.subject.maskId).toBe('subject');
    expect(solved.body.subject.coverage).toBeGreaterThan(0.01);
    expect(solved.body.subject.coverage).toBeLessThan(0.08);
    expect(solved.body.samples).toHaveLength(solved.body.subject.sampleCount);
    expect(solved.body.samples[0].points).toHaveLength(12);
    expect(solved.body.mask.id).toBe('subject');
    expect(solved.body.mask.shape).toBe('polygon');
    expect(solved.body.mask.keyframes).toHaveLength(solved.body.subject.sampleCount);
    const clip = solved.body.project.tracks[0].clips[0];
    expect(clip.subject.path).toHaveLength(solved.body.subject.sampleCount);
    expect(clip.subject.mode).toBe('show');
    expect(solved.body.history[0].ops.map((op: { op: string }) => op.op)).toEqual(['subject.set']);
    const revision = solved.body.project.revision as number;

    const dry = await call(studio, 'POST', 'api/projects/trip/subject', { clipId, mode: 'hide', store: false });
    expect(dry.status).toBe(200);
    expect(dry.body.subject.mode).toBe('hide');
    expect(dry.body.subject.sampleCount).toBeGreaterThanOrEqual(5);
    expect(dry.body.project.revision).toBe(revision);

    const removed = await call(studio, 'POST', 'api/projects/trip/ops', {
      ops: [{ op: 'subject.remove', args: { clipId } }],
    });
    expect(removed.status).toBe(200);
    expect(removed.body.project.tracks[0].clips[0].subject).toBeNull();
  });

  it('refuses a missing clip, a bad body and a clip without media', async () => {
    studio = await boot();
    await call(studio, 'POST', 'api/projects', { name: 'Trip', width: 640, height: 360, fps: 30 });
    const { clipId } = await placeVideo(studio, 'clip.mp4');
    const missingBody = await call(studio, 'POST', 'api/projects/trip/subject', {});
    expect(missingBody.status).toBe(400);
    expect(missingBody.body.error.code).toBe('INVALID_ARGS');
    const unknown = await call(studio, 'POST', 'api/projects/trip/subject', { clipId: 'clp_none' });
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe('CLIP_NOT_FOUND');
    const badMode = await call(studio, 'POST', 'api/projects/trip/subject', { clipId, mode: 'blur' });
    expect(badMode.status).toBe(400);
    expect(badMode.body.error.code).toBe('INVALID_ARGS');
    const read = await call(studio, 'GET', 'api/projects/trip');
    const trackId = read.body.project.tracks[0].id as string;
    const text = await call(studio, 'POST', 'api/projects/trip/ops', {
      ops: [{ op: 'clip.add', args: { trackId, start: 0, duration: 1, text: { value: 'hi' } } }],
    });
    expect(text.status).toBe(200);
    const textClipId = text.body.project.tracks[0].clips.find((candidate: { text: unknown }) => candidate.text !== null).id as string;
    const refused = await call(studio, 'POST', 'api/projects/trip/subject', { clipId: textClipId });
    expect(refused.status).toBe(400);
    expect(refused.body.error.code).toBe('INVALID_ARGS');
  });
});
