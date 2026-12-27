import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ProjectStore } from '@xuemint/core';
import { renderProject, resolveFfmpeg, type FfmpegPaths } from '@xuemint/render';
import { parseProject, regularMeshPoints, serializeProject } from '@xuemint/schema';
import { createServer, type ServerDeps } from '../src/server.js';

function run(bin: string, args: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 64 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve(stdout);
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
    id: 'prj_warp',
    name: 'Warp film',
    width: 320,
    height: 180,
    fps: 10,
    background: '#0F1F1B',
    tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_s', start: 0, duration: 2, in: 0 }] }],
    assets: [{ id: 'ast_s', kind: 'video', path: 'assets/static.mp4', duration: 2, width: 320, height: 180 }],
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

async function pixel(file: string, x: number, y: number): Promise<[number, number, number]> {
  const raw = await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
  const i = (y * 320 + x) * 3;
  return [raw[i]!, raw[i + 1]!, raw[i + 2]!];
}

beforeAll(async () => {
  paths = await resolveFfmpeg();
  media = await mkdtemp(join(tmpdir(), 'xuemint mcp warp media '));
  await run(paths.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=0x202020:s=320x180:r=10:d=2',
    '-f', 'lavfi', '-i', 'color=c=red:s=80x60:r=10:d=2',
    '-filter_complex', '[0:v][1:v]overlay=x=120:y=60:shortest=1',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(media, 'static.mp4'),
  ]);
});

afterAll(async () => {
  if (media) await rm(media, { recursive: true, force: true });
});

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint mcp warp '));
  dir = join(root, 'film');
  await mkdir(join(dir, 'assets'), { recursive: true });
  await writeFile(join(dir, 'assets', 'static.mp4'), await readFile(join(media, 'static.mp4')));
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

describe('warp tool (A40)', () => {
  it('stores pins, a regular mesh and liquify strokes and notes them in the timeline', async () => {
    const result = await harness.client.callTool({
      name: 'warp',
      arguments: {
        project: dir,
        clipId: 'clp_a',
        pins: [{ x: 0.25, y: 0.5, keyframes: [] }, { x: 0.5, y: 0.5, keyframes: [{ at: 0, x: 0.65, y: 0.5 }] }],
        mesh: { cols: 3, rows: 3 },
        liquify: [{ mode: 'push', x: 0.5, y: 0.5, radius: 0.3, strength: 0.8, dx: 0.1, dy: 0 }],
      },
    });
    expect(result.isError).toBeFalsy();
    const body = JSON.parse(text(result)) as {
      ok: boolean;
      revision: number;
      data: {
        stored: boolean;
        clipId: string;
        warp: { pins: unknown[]; mesh: { cols: number; rows: number; points: unknown[]; keyframes: unknown[] }; liquify: Array<{ mode: string; radius: number }> };
        timeline: string;
      };
    };
    expect(body).toMatchObject({ ok: true, revision: 1, data: { stored: true, clipId: 'clp_a' } });
    expect(body.data.warp.pins).toHaveLength(2);
    expect(body.data.warp.mesh.cols).toBe(3);
    expect(body.data.warp.mesh.rows).toBe(3);
    expect(body.data.warp.mesh.points).toEqual(regularMeshPoints(3, 3));
    expect(body.data.warp.mesh.keyframes).toEqual([]);
    expect(body.data.warp.liquify).toHaveLength(1);
    expect(body.data.warp.liquify[0]!.mode).toBe('push');
    expect(body.data.warp.liquify[0]!.radius).toBe(0.3);
    expect(body.data.timeline).toContain('warp pins 2 mesh 3x3 liquify 1');
  });

  it('returns the warp without storing when store is false', async () => {
    const result = await harness.client.callTool({
      name: 'warp',
      arguments: { project: dir, clipId: 'clp_a', pins: [{ x: 0.5, y: 0.5, keyframes: [{ at: 0, x: 0.6, y: 0.5 }] }], store: false },
    });
    expect(result.isError).toBeFalsy();
    const body = JSON.parse(text(result)) as { revision: number; data: { stored: boolean; warp: { pins: unknown[] } } };
    expect(body).toMatchObject({ revision: 0, data: { stored: false } });
    expect(body.data.warp.pins).toHaveLength(1);
    const read = JSON.parse(text(await harness.client.callTool({ name: 'project_read', arguments: { project: dir } }))) as { revision: number };
    expect(read.revision).toBe(0);
  });

  it('refuses an unknown clip, a bad mesh, a keyframe past the clip and a text clip, and removes a stored warp', async () => {
    const unknown = await harness.client.callTool({ name: 'warp', arguments: { project: dir, clipId: 'clp_none', pins: [] } });
    expect(unknown.isError).toBe(true);
    expect(JSON.parse(text(unknown))).toMatchObject({ ok: false, code: 'CLIP_NOT_FOUND' });
    const badMesh = await harness.client.callTool({ name: 'warp', arguments: { project: dir, clipId: 'clp_a', mesh: { cols: 9, rows: 3 } } });
    expect(badMesh.isError).toBe(true);
    expect(text(badMesh)).toMatch(/cols|rows|Invalid/i);
    const lateKey = await harness.client.callTool({
      name: 'warp',
      arguments: { project: dir, clipId: 'clp_a', pins: [{ x: 0.5, y: 0.5, keyframes: [{ at: 9, x: 0.6, y: 0.5 }] }] },
    });
    expect(lateKey.isError).toBe(true);
    expect(text(lateKey)).toMatch(/falls outside the clip/);
    const textClip = await harness.client.callTool({
      name: 'project_apply',
      arguments: { project: dir, ops: [{ op: 'clip.add', args: { trackId: 'trk_v1', start: 0, duration: 1, text: { value: 'hi' } } }] },
    });
    expect(textClip.isError).toBeFalsy();
    const textBody = JSON.parse(text(textClip)) as { data: { project: { tracks: Array<{ clips: Array<{ id: string; text: unknown }> }> } } };
    const textId = textBody.data.project.tracks[0]!.clips.find((clip) => clip.text !== null)!.id;
    const refused = await harness.client.callTool({ name: 'warp', arguments: { project: dir, clipId: textId, pins: [] } });
    expect(refused.isError).toBe(true);
    expect(JSON.parse(text(refused))).toMatchObject({ ok: false, code: 'INVALID_ARGS' });

    const stored = await harness.client.callTool({
      name: 'warp',
      arguments: { project: dir, clipId: 'clp_a', pins: [{ x: 0.5, y: 0.5, keyframes: [{ at: 0, x: 0.6, y: 0.5 }] }] },
    });
    expect(stored.isError).toBeFalsy();
    const removed = await harness.client.callTool({
      name: 'project_apply',
      arguments: { project: dir, ops: [{ op: 'warp.remove', args: { clipId: 'clp_a' } }] },
    });
    expect(removed.isError).toBeFalsy();
    const removedBody = JSON.parse(text(removed)) as { data: { project: { tracks: Array<{ clips: Array<{ warp: unknown }> }> } } };
    expect(removedBody.data.project.tracks[0]!.clips[0]!.warp).toBeNull();
  });

  it('bends the picture in a rendered still', async () => {
    const stored = await harness.client.callTool({
      name: 'warp',
      arguments: {
        project: dir,
        clipId: 'clp_a',
        pins: [
          { x: 0.25, y: 0.5, keyframes: [] },
          { x: 0.5, y: 0.5, keyframes: [{ at: 0, x: 0.65, y: 0.5 }] },
        ],
      },
    });
    expect(stored.isError).toBeFalsy();
    const still = await harness.client.callTool({ name: 'project_still', arguments: { project: dir, at: 0.5, out: 'out/warp.png' } });
    expect(still.isError).toBeFalsy();
    const out = (JSON.parse(text(still)) as { data: { out: string } }).data.out;
    const moved = await pixel(out, 250, 90);
    expect(moved[0]).toBeGreaterThan(180);
    expect(moved[1]).toBeLessThan(80);
    const left = await pixel(out, 130, 90);
    expect(Math.abs(left[0] - 32)).toBeLessThan(24);
  });
});
