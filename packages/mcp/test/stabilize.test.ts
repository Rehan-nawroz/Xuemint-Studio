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
    id: 'prj_stab',
    name: 'Stabilize film',
    width: 320,
    height: 180,
    fps: 10,
    background: '#0F1F1B',
    tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_s', start: 0, duration: 2, in: 0 }] }],
    assets: [{ id: 'ast_s', kind: 'video', path: 'assets/shaky.mp4', duration: 2, width: 320, height: 180 }],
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

async function whiteCentroid(file: string): Promise<{ count: number; x: number; y: number }> {
  const raw = await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
  let count = 0;
  let sx = 0;
  let sy = 0;
  for (let y = 0; y < 180; y += 1) {
    for (let x = 0; x < 320; x += 1) {
      const i = (y * 320 + x) * 3;
      if (raw[i]! > 200 && raw[i + 1]! > 200 && raw[i + 2]! > 200) {
        count += 1;
        sx += x;
        sy += y;
      }
    }
  }
  return { count, x: count === 0 ? 0 : sx / count, y: count === 0 ? 0 : sy / count };
}

beforeAll(async () => {
  paths = await resolveFfmpeg();
  media = await mkdtemp(join(tmpdir(), 'xuemint mcp stabilize media '));
  await run(paths.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=0x202020:s=320x180:r=10:d=2',
    '-f', 'lavfi', '-i', 'color=c=white:s=40x40:r=10:d=2',
    '-filter_complex', "[0:v][1:v]overlay=x='140+40*sin(2*PI*t*0.5)':y='70+15*sin(2*PI*t*0.75)':shortest=1",
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(media, 'shaky.mp4'),
  ]);
});

afterAll(async () => {
  if (media) await rm(media, { recursive: true, force: true });
});

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint mcp stabilize '));
  dir = join(root, 'film');
  await mkdir(join(dir, 'assets'), { recursive: true });
  await writeFile(join(dir, 'assets', 'shaky.mp4'), await readFile(join(media, 'shaky.mp4')));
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

describe('stabilize tool (A37)', () => {
  it('solves a correction path, stores it on the clip and notes it in the timeline', async () => {
    const result = await harness.client.callTool({
      name: 'stabilize',
      arguments: { project: dir, clipId: 'clp_a', smoothness: 0.5, crop: 0.2, method: 'position' },
    });
    expect(result.isError).toBeFalsy();
    const body = JSON.parse(text(result)) as {
      ok: boolean;
      revision: number;
      data: {
        stored: boolean;
        sampleCount: number;
        smoothness: number;
        crop: number;
        method: string;
        path: Array<{ at: number; x: number; y: number; scale: number }>;
        stabilize: { path: unknown[]; method: string };
        timeline: string;
      };
    };
    expect(body).toMatchObject({ ok: true, revision: 1, data: { stored: true, sampleCount: 20, smoothness: 0.5, crop: 0.2, method: 'position' } });
    expect(body.data.path).toHaveLength(20);
    expect(body.data.path[0]!.scale).toBeCloseTo(1 / (1 - 0.4), 4);
    expect(body.data.path.some((sample) => Math.abs(sample.x) > 0.01)).toBe(true);
    expect(body.data.stabilize.path).toHaveLength(20);
    expect(body.data.timeline).toContain('stabilize position smooth 0.5 crop 0.2');
  });

  it('returns the solved path without storing when store is false', async () => {
    const result = await harness.client.callTool({
      name: 'stabilize',
      arguments: { project: dir, clipId: 'clp_a', crop: 0.1, store: false },
    });
    expect(result.isError).toBeFalsy();
    const body = JSON.parse(text(result)) as { revision: number; data: { stored: boolean; stabilize: unknown; sampleCount: number; path: unknown[] } };
    expect(body).toMatchObject({ revision: 0, data: { stored: false, stabilize: null, sampleCount: 20 } });
    expect(body.data.path).toHaveLength(20);
    const read = JSON.parse(text(await harness.client.callTool({ name: 'project_read', arguments: { project: dir } }))) as { revision: number };
    expect(read.revision).toBe(0);
  });

  it('refuses an unknown clip, a bad method and a clip without media, and removes a stored stabilisation', async () => {
    const unknown = await harness.client.callTool({ name: 'stabilize', arguments: { project: dir, clipId: 'clp_none' } });
    expect(unknown.isError).toBe(true);
    expect(JSON.parse(text(unknown))).toMatchObject({ ok: false, code: 'CLIP_NOT_FOUND' });
    const badMethod = await harness.client.callTool({ name: 'stabilize', arguments: { project: dir, clipId: 'clp_a', method: 'warp' } });
    expect(badMethod.isError).toBe(true);
    expect(text(badMethod)).toMatch(/method|Invalid/i);
    const textClip = await harness.client.callTool({
      name: 'project_apply',
      arguments: { project: dir, ops: [{ op: 'clip.add', args: { trackId: 'trk_v1', start: 0, duration: 1, text: { value: 'hi' } } }] },
    });
    expect(textClip.isError).toBeFalsy();
    const textBody = JSON.parse(text(textClip)) as { data: { project: { tracks: Array<{ clips: Array<{ id: string; text: unknown }> }> } } };
    const textId = textBody.data.project.tracks[0]!.clips.find((clip) => clip.text !== null)!.id;
    const refused = await harness.client.callTool({ name: 'stabilize', arguments: { project: dir, clipId: textId } });
    expect(refused.isError).toBe(true);
    expect(JSON.parse(text(refused))).toMatchObject({ ok: false, code: 'INVALID_ARGS' });

    const stored = await harness.client.callTool({ name: 'stabilize', arguments: { project: dir, clipId: 'clp_a', crop: 0.2 } });
    expect(stored.isError).toBeFalsy();
    const removed = await harness.client.callTool({
      name: 'project_apply',
      arguments: { project: dir, ops: [{ op: 'stabilize.remove', args: { clipId: 'clp_a' } }] },
    });
    expect(removed.isError).toBeFalsy();
    const removedBody = JSON.parse(text(removed)) as { data: { project: { tracks: Array<{ clips: Array<{ stabilize: unknown }> }> } } };
    expect(removedBody.data.project.tracks[0]!.clips[0]!.stabilize).toBeNull();
  });

  it('renders a steadier still after stabilising', async () => {
    const before = await harness.client.callTool({ name: 'project_still', arguments: { project: dir, at: 0.5, out: 'out/before.png' } });
    expect(before.isError).toBeFalsy();
    const beforeBody = JSON.parse(text(before)) as { data: { out: string } };
    const shaky = await whiteCentroid(beforeBody.data.out);
    expect(Math.abs(shaky.x - 160)).toBeGreaterThan(25);
    const stored = await harness.client.callTool({ name: 'stabilize', arguments: { project: dir, clipId: 'clp_a', crop: 0.2 } });
    expect(stored.isError).toBeFalsy();
    const after = await harness.client.callTool({ name: 'project_still', arguments: { project: dir, at: 0.5, out: 'out/after.png' } });
    expect(after.isError).toBeFalsy();
    const afterBody = JSON.parse(text(after)) as { data: { out: string } };
    const steady = await whiteCentroid(afterBody.data.out);
    expect(steady.count).toBeGreaterThan(500);
    expect(Math.abs(steady.x - 160)).toBeLessThan(20);
  });
});
