import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ProjectStore } from '@xuemint/core';
import { renderProject, resolveFfmpeg, type FfmpegPaths } from '@xuemint/render';
import { parseProject, serializeProject } from '@xuemint/schema';
import { createServer, type ServerDeps } from '../src/server.js';

function run(bin: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 32 << 20 }, (error, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve();
    });
  });
}

const stubProbe = async () => ({ kind: 'video' as const, duration: 2, width: 320, height: 180 });

type Harness = { client: Client; close(): Promise<void> };

let paths: FfmpegPaths;
let media: string;
let root: string;
let dir: string;
let harness: Harness;

const document = (revision = 0) =>
  parseProject({
    schemaVersion: 1,
    id: 'prj_track',
    name: 'Track film',
    width: 320,
    height: 180,
    fps: 10,
    background: '#0F1F1B',
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [
          { id: 'clp_m', assetId: 'ast_m', start: 0, duration: 2, in: 0 },
          { id: 'clp_f', assetId: 'ast_f', start: 0, duration: 2, in: 0 },
        ],
      },
    ],
    assets: [
      { id: 'ast_m', kind: 'video', path: 'assets/moving.mp4', duration: 2, width: 320, height: 180 },
      { id: 'ast_f', kind: 'video', path: 'assets/face.mp4', duration: 2, width: 320, height: 180 },
    ],
    revision,
    updatedAt: new Date(0).toISOString(),
  });

function text(result: unknown): string {
  const content = (result as { content?: Array<{ type: string; text?: string }> }).content ?? [];
  return content.find((part) => part.type === 'text')?.text ?? '';
}

async function connect(deps: ServerDeps): Promise<Harness> {
  const server = await createServer(deps);
  const client = new Client({ name: 'xuemint-test', version: '0.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

beforeAll(async () => {
  paths = await resolveFfmpeg();
  media = await mkdtemp(join(tmpdir(), 'xuemint mcp track media '));
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=40x40:d=1', '-frames:v', '1', join(media, 'square.png')]);
  await run(paths.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=black:s=320x180:r=10:d=2',
    '-loop', '1', '-framerate', '10', '-i', join(media, 'square.png'),
    '-filter_complex', "[0:v][1:v]overlay=x='100+t*40':y=60:shortest=1",
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(media, 'moving.mp4'),
  ]);
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0xE0AC69:s=40x40', '-frames:v', '1', join(media, 'skin.png')]);
  await run(paths.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=black:s=320x180:r=10:d=2',
    '-loop', '1', '-framerate', '10', '-i', join(media, 'skin.png'),
    '-filter_complex', "[0:v][1:v]overlay=x='80+t*30':y=50:shortest=1",
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(media, 'face.mp4'),
  ]);
});

afterAll(async () => {
  if (media) await rm(media, { recursive: true, force: true });
});

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint mcp track '));
  dir = join(root, 'film');
  await mkdir(join(dir, 'assets'), { recursive: true });
  await writeFile(join(dir, 'assets', 'moving.mp4'), await readFile(join(media, 'moving.mp4')));
  await writeFile(join(dir, 'assets', 'face.mp4'), await readFile(join(media, 'face.mp4')));
  await writeFile(join(dir, 'project.json'), serializeProject(document()));
  harness = await connect({
    storeFor: (path) => ProjectStore.open(path, { probe: stubProbe }),
    render: renderProject,
    version: '0.0.0',
    author: { kind: 'agent', name: 'test' },
  });
});

afterEach(async () => {
  await harness.close();
  await rm(root, { recursive: true, force: true });
});

describe('track tool (A36)', () => {
  it('tracks a clip into a stored motion track and notes it in the timeline', async () => {
    const result = await harness.client.callTool({
      name: 'track',
      arguments: { project: dir, clipId: 'clp_m', kind: 'point', region: { x: 100 / 320, y: 60 / 180, width: 40 / 320, height: 40 / 180 } },
    });
    expect(result.isError).toBeFalsy();
    const body = JSON.parse(text(result)) as {
      ok: boolean;
      revision: number;
      data: {
        stored: boolean;
        sampleCount: number;
        samples: Array<{ at: number; x: number; y: number; confidence: number }>;
        track: { id: string; name: string; kind: string; samples: unknown[] };
        timeline: string;
      };
    };
    expect(body).toMatchObject({ ok: true, revision: 1, data: { stored: true, sampleCount: 20 } });
    expect(body.data.track.id).toMatch(/^mtr_/);
    expect(body.data.track.name).toBe('Point 1');
    expect(body.data.track.kind).toBe('point');
    expect(body.data.samples[0]!.x).toBeCloseTo(120 / 320, 2);
    expect(body.data.samples[19]!.x).toBeCloseTo(196 / 320, 2);
    expect(body.data.timeline).toContain(`motionTracks: ${body.data.track.id} "Point 1" point 20 samples 0→2`);
  });

  it('returns samples without storing when store is false', async () => {
    const result = await harness.client.callTool({
      name: 'track',
      arguments: { project: dir, clipId: 'clp_m', kind: 'point', region: { x: 100 / 320, y: 60 / 180, width: 40 / 320, height: 40 / 180 }, store: false },
    });
    expect(result.isError).toBeFalsy();
    const body = JSON.parse(text(result)) as { revision: number; data: { stored: boolean; track: unknown; sampleCount: number } };
    expect(body).toMatchObject({ revision: 0, data: { stored: false, track: null, sampleCount: 20 } });
    const read = JSON.parse(text(await harness.client.callTool({ name: 'project_read', arguments: { project: dir } }))) as { revision: number };
    expect(read.revision).toBe(0);
  });

  it('detects a face box and follows it', async () => {
    const result = await harness.client.callTool({ name: 'track', arguments: { project: dir, clipId: 'clp_m', kind: 'face' } });
    expect(result.isError).toBe(true);
    expect(JSON.parse(text(result))).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
    const face = await harness.client.callTool({ name: 'track', arguments: { project: dir, clipId: 'clp_f', kind: 'face' } });
    expect(face.isError).toBeFalsy();
    const body = JSON.parse(text(face)) as { data: { track: { kind: string }; region: { x: number; width: number }; samples: Array<{ x: number; y: number }> } };
    expect(body.data.track.kind).toBe('face');
    expect(body.data.region.x).toBeGreaterThan(0.2);
    expect(body.data.region.x).toBeLessThan(0.27);
    expect(body.data.samples[0]!.x).toBeCloseTo(0.3125, 1);
    expect(body.data.samples[19]!.x).toBeCloseTo(0.49, 1);
  });

  it('bakes keyframes with apply and links a clip to the track', async () => {
    const tracked = await harness.client.callTool({
      name: 'track',
      arguments: { project: dir, clipId: 'clp_m', kind: 'point', region: { x: 100 / 320, y: 60 / 180, width: 40 / 320, height: 40 / 180 }, apply: 'position' },
    });
    expect(tracked.isError).toBeFalsy();
    const body = JSON.parse(text(tracked)) as { revision: number; data: { track: { id: string }; applied: string; timeline: string } };
    expect(body.data.applied).toBe('position');
    expect(body.data.timeline).toContain('keys x(');
    const linked = await harness.client.callTool({
      name: 'project_apply',
      arguments: {
        project: dir,
        ops: [
          {
            op: 'link.add',
            args: { target: { kind: 'clip', clipId: 'clp_m', property: 'x' }, source: { kind: 'track', trackId: body.data.track.id, property: 'x' } },
          },
        ],
      },
    });
    expect(linked.isError).toBeFalsy();
    const linkedBody = JSON.parse(text(linked)) as { data: { timeline: string } };
    expect(linkedBody.data.timeline).toContain('track x←Point 1.x');
    expect(linkedBody.data.timeline).toContain('clp_m.x ← track Point 1 x');
  });

  it('refuses an unknown clip and an apply without store', async () => {
    const missing = await harness.client.callTool({ name: 'track', arguments: { project: dir, clipId: 'clp_none', kind: 'point' } });
    expect(missing.isError).toBe(true);
    expect(JSON.parse(text(missing))).toMatchObject({ ok: false, code: 'CLIP_NOT_FOUND' });
    const bad = await harness.client.callTool({ name: 'track', arguments: { project: dir, clipId: 'clp_m', kind: 'point', store: false, apply: 'x' } });
    expect(bad.isError).toBe(true);
    expect(JSON.parse(text(bad))).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
  });
});
