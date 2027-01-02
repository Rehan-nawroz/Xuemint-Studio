import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/run.js';

type Lines = { out: string[]; err: string[] };

let root: string;
let dir: string;

function makeIo(lines: Lines, env: Record<string, string | undefined> = {}): Parameters<typeof run>[1] {
  return { out: (line) => lines.out.push(line), err: (line) => lines.err.push(line), cwd: root, env };
}

async function cli(argv: string[]): Promise<{ code: number; out: string[]; err: string[] }> {
  const lines: Lines = { out: [], err: [] };
  const code = await run(argv, makeIo(lines));
  return { code, ...lines };
}

function ffmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], (error) => (error ? reject(error) : resolve()));
  });
}

type ClipDoc = { id: string; assetId: string | null; waveform: Record<string, unknown> | null };
type ProjectDoc = {
  assets: Array<{ id: string; kind: string; path: string }>;
  tracks: Array<{ id: string; kind: string; clips: ClipDoc[] }>;
};

async function readProject(): Promise<ProjectDoc> {
  return JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as ProjectDoc;
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint cli waveform '));
  dir = join(root, 'film');
  expect((await cli(['new', dir, '--size', '64x36', '--fps', '10'])).code).toBe(0);
  const tone = join(root, 'tone.wav');
  await ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=4:sample_rate=48000', tone]);
  expect((await cli(['track', dir, 'add', 'audio', '--name', 'Sound', '--json'])).code).toBe(0);
  const doc = await readProject();
  const audioTrack = doc.tracks.find((track) => track.kind === 'audio')!;
  expect((await cli(['add', dir, '--asset', tone, '--track', audioTrack.id, '--at', '0', '--duration', '4', '--json'])).code).toBe(0);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function prepareAudioClip(): Promise<{ assetId: string; clipId: string }> {
  const doc = await readProject();
  const audioTrack = doc.tracks.find((track) => track.kind === 'audio')!;
  const asset = doc.assets.find((candidate) => candidate.kind === 'audio')!;
  const clipId = audioTrack.clips[0]!.id;
  const beats = await cli(['beats', dir, '--asset', asset.id, '--store', '--json']);
  expect(beats.code).toBe(0);
  expect(JSON.parse(beats.out.at(-1)!).stored).toBe(true);
  return { assetId: asset.id, clipId };
}

describe('CLI waveform command (BP8)', () => {
  it('adds, shows and edits a waveform layer from a stored audio analysis', async () => {
    const { clipId } = await prepareAudioClip();
    const added = await cli([
      'waveform',
      dir,
      'add',
      '--source',
      clipId,
      '--style',
      'dashes',
      '--bars',
      '24',
      '--gap',
      '0.25',
      '--height',
      '0.3',
      '--min-height',
      '0.08',
      '--slant',
      '25',
      '--variation',
      '0.5',
      '--pulse',
      '2',
      '--seed',
      '7',
      '--center-gap',
      '0.2',
      '--color',
      '#FF0000',
      '--color2',
      '#0000FF',
      '--opacity',
      '0.9',
      '--glow',
      '0.4',
      '--blend',
      'screen',
      '--at',
      '0.5',
      '--duration',
      '3',
      '--json',
    ]);
    expect(added.code).toBe(0);
    let doc = await readProject();
    const videoTrack = doc.tracks.find((track) => track.kind === 'video')!;
    expect(videoTrack).toBeDefined();
    const clip = videoTrack.clips[0]!;
    expect(clip.assetId).toBeNull();
    expect(clip.waveform).toEqual({
      sourceClipId: clipId,
      style: 'dashes',
      bars: 24,
      gap: 0.25,
      height: 0.3,
      minHeight: 0.08,
      slant: 25,
      variation: 0.5,
      pulse: 2,
      seed: 7,
      centerGap: 0.2,
      color: '#ff0000',
      color2: '#0000ff',
      opacity: 0.9,
      blend: 'screen',
      glow: 0.4,
    });
    expect(clip.start).toBe(0.5);
    expect(clip.duration).toBe(3);

    const shown = await cli(['waveform', dir, 'show', clip.id]);
    expect(shown.code).toBe(0);
    expect(JSON.parse(shown.out.at(-1)!).layer).toEqual(clip.waveform);

    const edited = await cli([
      'waveform',
      dir,
      'set',
      clip.id,
      '--style',
      'line',
      '--bars',
      '32',
      '--height',
      '0.5',
      '--seed',
      '9',
      '--color',
      '#00FF00',
      '--blend',
      'add',
      '--json',
    ]);
    expect(edited.code).toBe(0);
    doc = await readProject();
    const updated = doc.tracks.find((track) => track.kind === 'video')!.clips[0]!;
    expect(updated.waveform).toMatchObject({
      sourceClipId: clipId,
      style: 'line',
      bars: 32,
      height: 0.5,
      seed: 9,
      color: '#00ff00',
      color2: '#0000ff',
      centerGap: 0.2,
      blend: 'add',
    });
    expect(updated.id).toBe(clip.id);
    expect(updated.duration).toBe(3);
  });

  it('reports waveform usage and validation errors', async () => {
    const { clipId } = await prepareAudioClip();
    const missingSource = await cli(['waveform', dir, 'add']);
    expect(missingSource.code).toBe(2);
    expect(missingSource.err.join('\n')).toMatch(/--source/);

    const unknownSource = await cli(['waveform', dir, 'add', '--source', 'clp_missing', '--json']);
    expect(unknownSource.code).toBe(1);
    expect(unknownSource.out.join('\n')).toMatch(/INVALID_ARGS/);

    const badStyle = await cli(['waveform', dir, 'add', '--source', clipId, '--style', 'wave']);
    expect(badStyle.code).toBe(2);
    expect(badStyle.err.join('\n')).toMatch(/bars, dots, dashes, line/);

    const added = await cli(['waveform', dir, 'add', '--source', clipId, '--json']);
    expect(added.code).toBe(0);
    const waveformClip = (await readProject()).tracks.find((track) => track.kind === 'video')!.clips[0]!;

    const noFlags = await cli(['waveform', dir, 'set', waveformClip.id]);
    expect(noFlags.code).toBe(2);

    const notWaveform = await cli(['waveform', dir, 'set', clipId, '--style', 'bars']);
    expect(notWaveform.code).toBe(1);
    expect(notWaveform.err.join('\n')).toMatch(/NOT_WAVEFORM_CLIP/);

    const notWaveformShow = await cli(['waveform', dir, 'show', clipId]);
    expect(notWaveformShow.code).toBe(1);
    expect(notWaveformShow.err.join('\n')).toMatch(/NOT_WAVEFORM_CLIP/);

    const badAction = await cli(['waveform', dir, 'paint']);
    expect(badAction.code).toBe(2);

    const missingClip = await cli(['waveform', dir, 'show', 'clp_missing']);
    expect(missingClip.code).toBe(1);
    expect(missingClip.err.join('\n')).toMatch(/CLIP_NOT_FOUND/);
  });
});
