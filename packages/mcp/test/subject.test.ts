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
    id: 'prj_subject',
    name: 'Subject film',
    width: 320,
    height: 180,
    fps: 10,
    background: '#0F1F1B',
    tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_s', start: 0, duration: 2, in: 0 }] }],
    assets: [{ id: 'ast_s', kind: 'video', path: 'assets/subject.mp4', duration: 2, width: 320, height: 180 }],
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
  media = await mkdtemp(join(tmpdir(), 'xuemint mcp subject media '));
  await run(paths.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=0x202020:s=320x180:r=10:d=2',
    '-f', 'lavfi', '-i', 'color=c=red:s=40x40:r=10:d=2',
    '-filter_complex', "[0:v][1:v]overlay=x='60+80*t':y='70':shortest=1",
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(media, 'subject.mp4'),
  ]);
});

afterAll(async () => {
  if (media) await rm(media, { recursive: true, force: true });
});

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint mcp subject '));
  dir = join(root, 'film');
  await mkdir(join(dir, 'assets'), { recursive: true });
  await writeFile(join(dir, 'assets', 'subject.mp4'), await readFile(join(media, 'subject.mp4')));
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

describe('subject tool (A38)', () => {
  it('isolates a subject, stores the outline on the clip and notes it in the timeline', async () => {
    const result = await harness.client.callTool({
      name: 'subject',
      arguments: { project: dir, clipId: 'clp_a', seed: { x: 0.5, y: 0.5 }, points: 12 },
    });
    expect(result.isError).toBeFalsy();
    const body = JSON.parse(text(result)) as {
      ok: boolean;
      revision: number;
      data: {
        stored: boolean;
        clipId: string;
        subject: { mode: string; points: number; sampleCount: number; coverage: number; maskId: string; path: unknown[] };
        mask: { id: string; shape: string; keyframes: unknown[] };
        samples: Array<{ at: number; points: Array<{ x: number; y: number }> }>;
        timeline: string;
      };
    };
    expect(body).toMatchObject({ ok: true, revision: 1, data: { stored: true, clipId: 'clp_a' } });
    expect(body.data.subject.mode).toBe('show');
    expect(body.data.subject.points).toBe(12);
    expect(body.data.subject.sampleCount).toBe(20);
    expect(body.data.subject.maskId).toBe('subject');
    expect(body.data.subject.coverage).toBeGreaterThan(0.015);
    expect(body.data.subject.coverage).toBeLessThan(0.05);
    expect(body.data.subject.path).toHaveLength(20);
    expect(body.data.samples).toHaveLength(20);
    expect(body.data.samples[0]!.points).toHaveLength(12);
    expect(body.data.mask.id).toBe('subject');
    expect(body.data.mask.shape).toBe('polygon');
    expect(body.data.mask.keyframes).toHaveLength(20);
    expect(body.data.timeline).toContain('subject show 20 samples');
  });

  it('returns the solved outline without storing when store is false', async () => {
    const result = await harness.client.callTool({
      name: 'subject',
      arguments: { project: dir, clipId: 'clp_a', mode: 'hide', store: false },
    });
    expect(result.isError).toBeFalsy();
    const body = JSON.parse(text(result)) as { revision: number; data: { stored: boolean; subject: { mode: string; sampleCount: number } } };
    expect(body).toMatchObject({ revision: 0, data: { stored: false, subject: { mode: 'hide', sampleCount: 20 } } });
    const read = JSON.parse(text(await harness.client.callTool({ name: 'project_read', arguments: { project: dir } }))) as { revision: number };
    expect(read.revision).toBe(0);
  });

  it('refuses an unknown clip, a bad mode and a clip without media, and removes a stored isolation', async () => {
    const unknown = await harness.client.callTool({ name: 'subject', arguments: { project: dir, clipId: 'clp_none' } });
    expect(unknown.isError).toBe(true);
    expect(JSON.parse(text(unknown))).toMatchObject({ ok: false, code: 'CLIP_NOT_FOUND' });
    const badMode = await harness.client.callTool({ name: 'subject', arguments: { project: dir, clipId: 'clp_a', mode: 'blur' } });
    expect(badMode.isError).toBe(true);
    expect(text(badMode)).toMatch(/mode|Invalid/i);
    const textClip = await harness.client.callTool({
      name: 'project_apply',
      arguments: { project: dir, ops: [{ op: 'clip.add', args: { trackId: 'trk_v1', start: 0, duration: 1, text: { value: 'hi' } } }] },
    });
    expect(textClip.isError).toBeFalsy();
    const textBody = JSON.parse(text(textClip)) as { data: { project: { tracks: Array<{ clips: Array<{ id: string; text: unknown }> }> } } };
    const textId = textBody.data.project.tracks[0]!.clips.find((clip) => clip.text !== null)!.id;
    const refused = await harness.client.callTool({ name: 'subject', arguments: { project: dir, clipId: textId } });
    expect(refused.isError).toBe(true);
    expect(JSON.parse(text(refused))).toMatchObject({ ok: false, code: 'INVALID_ARGS' });

    const stored = await harness.client.callTool({ name: 'subject', arguments: { project: dir, clipId: 'clp_a' } });
    expect(stored.isError).toBeFalsy();
    const removed = await harness.client.callTool({
      name: 'project_apply',
      arguments: { project: dir, ops: [{ op: 'subject.remove', args: { clipId: 'clp_a' } }] },
    });
    expect(removed.isError).toBeFalsy();
    const removedBody = JSON.parse(text(removed)) as { data: { project: { tracks: Array<{ clips: Array<{ subject: unknown }> }> } } };
    expect(removedBody.data.project.tracks[0]!.clips[0]!.subject).toBeNull();
  });

  it('cuts the subject out in show mode and removes it in hide mode', async () => {
    const show = await harness.client.callTool({ name: 'subject', arguments: { project: dir, clipId: 'clp_a', mode: 'show' } });
    expect(show.isError).toBeFalsy();
    const showStill = await harness.client.callTool({ name: 'project_still', arguments: { project: dir, at: 0.5, out: 'out/show.png' } });
    expect(showStill.isError).toBeFalsy();
    const showOut = (JSON.parse(text(showStill)) as { data: { out: string } }).data.out;
    const centre = await pixel(showOut, 120, 90);
    expect(centre[0]).toBeGreaterThan(180);
    expect(centre[1]).toBeLessThan(80);
    const corner = await pixel(showOut, 5, 5);
    expect(corner[0]).toBeLessThan(60);
    expect(corner[1]).toBeLessThan(60);

    const hide = await harness.client.callTool({ name: 'subject', arguments: { project: dir, clipId: 'clp_a', mode: 'hide' } });
    expect(hide.isError).toBeFalsy();
    const hideStill = await harness.client.callTool({ name: 'project_still', arguments: { project: dir, at: 0.5, out: 'out/hide.png' } });
    expect(hideStill.isError).toBeFalsy();
    const hideOut = (JSON.parse(text(hideStill)) as { data: { out: string } }).data.out;
    const hiddenCentre = await pixel(hideOut, 120, 90);
    expect(hiddenCentre[0]).toBeLessThan(80);
    const hiddenCorner = await pixel(hideOut, 5, 5);
    expect(hiddenCorner[0]).toBeGreaterThan(20);
    expect(hiddenCorner[0]).toBeLessThan(60);
  }, 60_000);
});
