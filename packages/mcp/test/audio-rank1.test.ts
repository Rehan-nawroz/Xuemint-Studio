import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ProjectStore } from '@xuemint/core';
import { parseProject, serializeProject } from '@xuemint/schema';
import { renderProject } from '@xuemint/render';
import { createServer } from '../src/server.js';

const stubProbe = async () => ({ kind: 'audio' as const, duration: 4, width: null, height: null });

let root: string;
let dir: string;
let client: Client;
let close: () => Promise<void>;

type ToolResult = { content?: Array<{ type: string; text?: string }>; isError?: boolean };

async function call(name: string, args: Record<string, unknown>): Promise<{ ok: boolean; revision?: number; data?: Record<string, unknown>; code?: string; message?: string }> {
  const response = (await client.callTool({ name, arguments: args })) as ToolResult;
  return JSON.parse(response.content?.find((part) => part.type === 'text')?.text ?? '{}') as {
    ok: boolean;
    revision?: number;
    data?: Record<string, unknown>;
    code?: string;
    message?: string;
  };
}

function ffmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], (error) => (error ? reject(error) : resolve()));
  });
}

const document = () =>
  parseProject({
    schemaVersion: 4,
    revision: 0,
    updatedAt: new Date(0).toISOString(),
    id: 'prj_audio_rank1',
    name: 'Audio rank 1',
    width: 64,
    height: 36,
    fps: 10,
    background: '#000000',
    assets: [
      { id: 'ast_voice', kind: 'audio', path: 'assets/voice.wav', duration: 4, width: null, height: null },
      { id: 'ast_music', kind: 'audio', path: 'assets/music.wav', duration: 6, width: null, height: null },
      { id: 'ast_clicks', kind: 'audio', path: 'assets/clicks.wav', duration: 12, width: null, height: null },
    ],
    tracks: [
      { id: 'trk_voice', kind: 'audio', clips: [{ id: 'clp_voice', assetId: 'ast_voice', start: 0, duration: 4, in: 0 }] },
      { id: 'trk_music', kind: 'audio', clips: [{ id: 'clp_music', assetId: 'ast_music', start: 0, duration: 4, in: 0 }] },
    ],
  });

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint mcp audio '));
  dir = join(root, 'film');
  await mkdir(join(dir, 'assets'), { recursive: true });
  await ffmpeg(['-f', 'lavfi', '-i', 'aevalsrc=0.25*sin(2*PI*250*t)+0.2*sin(2*PI*3000*t):d=4:s=48000', join(dir, 'assets', 'voice.wav')]);
  await ffmpeg(['-f', 'lavfi', '-i', 'aevalsrc=0.5*sin(2*PI*220*t):d=6:s=48000', join(dir, 'assets', 'music.wav')]);
  await ffmpeg([
    '-f',
    'lavfi',
    '-i',
    'aevalsrc=0.8*exp(-60*mod(t\\,0.5))*sin(2*PI*if(eq(mod(floor(t*2+0.001)\\,4)\\,0)\\,110\\,440)*t):d=12:s=22050',
    join(dir, 'assets', 'clicks.wav'),
  ]);
  await writeFile(join(dir, 'project.json'), serializeProject(document()));
  const server = await createServer({
    storeFor: (path) => ProjectStore.open(path, { probe: stubProbe }),
    render: renderProject,
    version: '0.0.0',
    author: { kind: 'agent', name: 'test' },
  });
  client = new Client({ name: 'xuemint-test', version: '0.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  close = async () => {
    await client.close();
    await server.close();
  };
});

afterEach(async () => {
  await close();
  await rm(root, { recursive: true, force: true });
});

describe('rank 1 MCP: rhythm, jobs, measured carve and loudness normalisation', () => {
  it('reports rhythm, downbeats and a tempo curve through audio_rhythm', async () => {
    const body = await call('audio_rhythm', { project: dir, file: 'assets/clicks.wav' });
    expect(body.ok).toBe(true);
    const report = body.data as {
      bpm: number | null;
      beats: { times: number[]; confidence?: number };
      downbeats: { times: number[]; meter: number | null };
      tempo: { value: number | null; curve: Array<{ t: number; bpm: number }> };
    };
    expect(report.bpm).toBe(120);
    expect(report.tempo.value).toBe(120);
    expect(report.beats.times.length).toBeGreaterThanOrEqual(20);
    expect(report.downbeats.meter).toBe(4);
    expect(report.downbeats.times.length).toBeGreaterThanOrEqual(4);
    expect(report.tempo.curve.length).toBeGreaterThanOrEqual(2);

    const bad = await call('audio_rhythm', { project: dir, file: 'assets/clicks.wav', start: 5, end: 2 });
    expect(bad.ok).toBe(false);
    expect(bad.code).toBe('INVALID_ARGS');
  }, 30_000);

  it('lists FX jobs and applies one as a peaking eqBand', async () => {
    const listed = await call('audio_fx', { project: dir, action: 'list' });
    expect(listed.ok).toBe(true);
    expect((listed.data?.jobs as Array<{ id: string }>).map((job) => job.id)).toContain('add-clarity');
    expect((listed.data?.presets as Array<{ id: string }>).some((preset) => preset.id === 'hall')).toBe(true);

    const applied = await call('audio_fx', { project: dir, action: 'apply', preset: 'add-clarity', clipId: 'clp_music' });
    expect(applied.ok).toBe(true);
    expect(applied.data?.job).toBe('add-clarity');
    expect(applied.data?.clipIds).toEqual(['clp_music']);
    const project = applied.data?.project as { tracks: Array<{ id: string; clips: Array<{ eqBands: unknown[] }> }> };
    expect(project.tracks.find((track) => track.id === 'trk_music')!.clips[0]!.eqBands).toEqual([{ kind: 'peaking', hz: 3000, gain: 2.5, q: 1 }]);
    expect(project.tracks.find((track) => track.id === 'trk_voice')!.clips[0]!.eqBands).toEqual([]);

    const withProfile = await call('audio_fx', { project: dir, action: 'apply', preset: 'add-clarity', profile: 'voice' });
    expect(withProfile.ok).toBe(false);
    expect(withProfile.code).toBe('INVALID_ARGS');
  });

  it('carves by band dip with strength and writes eqBands plus volume keyframes', async () => {
    const body = await call('carve', { project: dir, voiceTrackId: 'trk_voice', musicTrackId: 'trk_music', strength: 0.25 });
    expect(body.ok).toBe(true);
    expect(body.data?.mode).toBe('band-dip');
    expect(body.data?.clipIds).toEqual(['clp_music']);
    expect(body.data?.bands as number).toBeGreaterThan(0);
    expect(String(body.data?.summary)).toContain('dipping');
    const project = body.data?.project as {
      tracks: Array<{ id: string; clips: Array<{ eqBands: Array<{ kind: string; gain: number }>; keyframes: { volume?: unknown[] } }> }>;
    };
    const music = project.tracks.find((track) => track.id === 'trk_music')!.clips[0]!;
    expect(music.eqBands.length).toBeGreaterThan(0);
    expect(music.eqBands.every((band) => band.kind === 'peaking' && band.gain < 0)).toBe(true);
    expect(music.keyframes.volume?.length ?? 0).toBeGreaterThan(2);
    expect(project.tracks.find((track) => track.id === 'trk_voice')!.clips[0]!.eqBands).toEqual([]);
  }, 30_000);

  it('normalizes a clip to a LUFS target and matches a reference clip', async () => {
    const dry = await call('normalize_audio', { project: dir, clipId: 'clp_music', lufs: -16, dryRun: true });
    expect(dry.ok).toBe(true);
    expect(dry.data?.mode).toBe('absolute');
    expect(dry.data?.applied).toBe(false);
    expect(dry.data?.volume as number).toBeLessThan(1);
    expect(dry.data?.limitedBy).toBeNull();

    const applied = await call('normalize_audio', { project: dir, clipId: 'clp_music', lufs: -16 });
    expect(applied.ok).toBe(true);
    expect(applied.data?.applied).toBe(true);
    expect(applied.data?.outcome).toBe('change');
    expect(applied.data?.projectedLufs as number).toBeCloseTo(-16, 1);

    const again = await call('normalize_audio', { project: dir, clipId: 'clp_music', lufs: -16 });
    expect(again.ok).toBe(true);
    expect(again.data?.applied).toBe(false);
    expect(again.data?.outcome).toBe('matched');

    const reference = await call('normalize_audio', { project: dir, clipId: 'clp_voice', referenceClipId: 'clp_music' });
    expect(reference.ok).toBe(true);
    expect(reference.data?.mode).toBe('reference');
    expect(reference.data?.referenceId).toBe('clp_music');
    expect(Math.abs((reference.data?.projectedLufs as number) - (reference.data?.referenceLufs as number))).toBeLessThanOrEqual(1.5);

    const same = await call('normalize_audio', { project: dir, clipId: 'clp_music', referenceClipId: 'clp_music' });
    expect(same.ok).toBe(false);
    expect(same.code).toBe('INVALID_ARGS');
  }, 60_000);
});
