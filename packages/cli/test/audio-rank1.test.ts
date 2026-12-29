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

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint cli audio '));
  dir = join(root, 'film');
  expect((await cli(['new', dir, '--size', '64x36', '--fps', '10'])).code).toBe(0);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('rank 1 CLI: rhythm, measured carve, jobs and normalize-audio', () => {
  it('reports rhythm, applies FX jobs, carves by band dip and normalizes loudness', async () => {
    const voice = join(root, 'voice.wav');
    const music = join(root, 'music.wav');
    const clicks = join(root, 'clicks.wav');
    await ffmpeg(['-f', 'lavfi', '-i', 'aevalsrc=0.25*sin(2*PI*250*t)+0.2*sin(2*PI*3000*t):d=4:s=48000', voice]);
    await ffmpeg(['-f', 'lavfi', '-i', 'aevalsrc=0.5*sin(2*PI*220*t):d=6:s=48000', music]);
    await ffmpeg([
      '-f',
      'lavfi',
      '-i',
      'aevalsrc=0.8*exp(-60*mod(t\\,0.5))*sin(2*PI*if(eq(mod(floor(t*2+0.001)\\,4)\\,0)\\,110\\,440)*t):d=12:s=22050',
      clicks,
    ]);

    expect((await cli(['track', dir, 'add', 'audio', '--name', 'Voice', '--json'])).code).toBe(0);
    expect((await cli(['track', dir, 'add', 'audio', '--name', 'Music', '--json'])).code).toBe(0);
    const doc = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as { tracks: Array<{ id: string; kind: string; name: string }> };
    const audioTracks = doc.tracks.filter((track) => track.kind === 'audio');
    const voiceTrack = audioTracks.find((track) => track.name === 'Voice')!;
    const musicTrack = audioTracks.find((track) => track.name === 'Music')!;
    expect((await cli(['add', dir, '--asset', voice, '--track', voiceTrack.id, '--at', '0', '--duration', '4', '--json'])).code).toBe(0);
    expect((await cli(['add', dir, '--asset', music, '--track', musicTrack.id, '--at', '0', '--duration', '4', '--json'])).code).toBe(0);
    const placed = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ id: string; clips: Array<{ id: string; eqBands: unknown[]; keyframes: { volume?: unknown[] } }> }>;
    };
    const voiceClipId = placed.tracks.find((track) => track.id === voiceTrack.id)!.clips[0]!.id;
    const musicClipId = placed.tracks.find((track) => track.id === musicTrack.id)!.clips[0]!.id;

    const set = await cli(['set', dir, 'clip', voiceClipId, '--eq-bands', '[{"kind":"highpass","hz":80}]', '--json']);
    expect(set.code).toBe(0);
    const afterSet = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ id: string; clips: Array<{ id: string; eqBands: Array<{ kind: string; hz: number; gain: number; q: number }> }> }>;
    };
    expect(afterSet.tracks.find((track) => track.id === voiceTrack.id)!.clips[0]!.eqBands).toEqual([{ kind: 'highpass', hz: 80, gain: 0, q: 1 }]);
    expect((await cli(['set', dir, 'clip', voiceClipId, '--eq-bands', '[]', '--json'])).code).toBe(0);

    const listed = await cli(['audio-fx', 'list', '--json']);
    expect(listed.code).toBe(0);
    const catalogue = JSON.parse(listed.out.at(-1)!) as { ok: boolean; presets: Array<{ id: string }>; jobs: Array<{ id: string }> };
    expect(catalogue.ok).toBe(true);
    expect(catalogue.jobs.map((job) => job.id)).toContain('add-clarity');
    expect(catalogue.presets.some((preset) => preset.id === 'megaphone')).toBe(true);

    const job = await cli(['audio-fx', 'apply', dir, 'add-clarity', '--clip', musicClipId, '--json']);
    expect(job.code).toBe(0);
    const jobResult = JSON.parse(job.out.at(-1)!) as { ok: boolean; job: string; clipIds: string[] };
    expect(jobResult.ok).toBe(true);
    expect(jobResult.job).toBe('add-clarity');
    expect(jobResult.clipIds).toEqual([musicClipId]);

    const unknown = await cli(['audio-fx', 'apply', dir, 'no-such-thing', '--json']);
    expect(unknown.code).toBe(2);

    const rhythmJson = await cli(['rhythm', dir, '--file', clicks, '--json']);
    expect(rhythmJson.code).toBe(0);
    const rhythm = JSON.parse(rhythmJson.out.at(-1)!) as {
      ok: boolean;
      bpm: number | null;
      beats: { times: number[]; confidence?: number };
      downbeats: { times: number[]; meter: number | null };
      tempo: { value: number | null; curve: Array<{ t: number; bpm: number }> };
    };
    expect(rhythm.ok).toBe(true);
    expect(rhythm.bpm).toBe(120);
    expect(rhythm.tempo.value).toBe(120);
    expect(rhythm.beats.times.length).toBeGreaterThanOrEqual(20);
    expect(rhythm.downbeats.meter).toBe(4);
    expect(rhythm.downbeats.times.length).toBeGreaterThanOrEqual(4);
    expect(rhythm.tempo.curve.length).toBeGreaterThanOrEqual(2);
    const rhythmText = await cli(['rhythm', dir, '--file', clicks]);
    expect(rhythmText.code).toBe(0);
    expect(rhythmText.out.join('\n')).toContain('Tempo: 120 BPM');

    const carved = await cli(['carve', dir, '--voice', voiceTrack.id, '--music', musicTrack.id, '--strength', '0.25', '--json']);
    expect(carved.code).toBe(0);
    const carvedResult = JSON.parse(carved.out.at(-1)!) as { ok: boolean; mode: string; clipIds: string[]; bands: number; summary: string };
    expect(carvedResult.ok).toBe(true);
    expect(carvedResult.mode).toBe('band-dip');
    expect(carvedResult.clipIds).toEqual([musicClipId]);
    expect(carvedResult.bands).toBeGreaterThan(0);
    expect(carvedResult.summary).toContain('dipping');
    const afterCarve = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ id: string; clips: Array<{ id: string; eqBands: Array<{ kind: string; gain: number }>; keyframes: { volume?: Array<{ at: number; value: number }> } }> }>;
    };
    const musicClip = afterCarve.tracks.find((track) => track.id === musicTrack.id)!.clips[0]!;
    expect(musicClip.eqBands.length).toBe(carvedResult.bands);
    expect(musicClip.eqBands.every((band) => band.kind === 'peaking' && band.gain < 0)).toBe(true);
    expect(musicClip.keyframes.volume?.length ?? 0).toBeGreaterThan(2);
    expect(afterCarve.tracks.find((track) => track.id === voiceTrack.id)!.clips[0]!.eqBands).toEqual([]);

    const dry = await cli(['normalize-audio', dir, '--clip', musicClipId, '--lufs', '-16', '--dry-run', '--json']);
    expect(dry.code).toBe(0);
    const dryResult = JSON.parse(dry.out.at(-1)!) as { ok: boolean; mode: string; applied: boolean; outcome: string; volume: number; sourceLufs: number; gainDb: number; limitedBy: string | null };
    expect(dryResult.ok).toBe(true);
    expect(dryResult.mode).toBe('absolute');
    expect(dryResult.applied).toBe(false);
    expect(dryResult.sourceLufs).toBeGreaterThan(-12);
    expect(dryResult.volume).toBeLessThan(1);
    expect(dryResult.gainDb).toBeLessThan(-5);
    expect(dryResult.limitedBy).toBeNull();

    const normalized = await cli(['normalize-audio', dir, '--clip', musicClipId, '--lufs', '-16', '--json']);
    expect(normalized.code).toBe(0);
    const normalizedResult = JSON.parse(normalized.out.at(-1)!) as { ok: boolean; applied: boolean; outcome: string; volume: number; projectedLufs: number; revision: number };
    expect(normalizedResult.ok).toBe(true);
    expect(normalizedResult.applied).toBe(true);
    expect(normalizedResult.outcome).toBe('change');
    expect(normalizedResult.projectedLufs).toBeCloseTo(-16, 1);
    const afterNormalize = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as { tracks: Array<{ id: string; clips: Array<{ id: string; volume: number }> }> };
    const normalizedVolume = afterNormalize.tracks.find((track) => track.id === musicTrack.id)!.clips[0]!.volume;
    expect(normalizedVolume).toBeCloseTo(normalizedResult.volume, 3);

    const again = await cli(['normalize-audio', dir, '--clip', musicClipId, '--lufs', '-16', '--json']);
    expect(again.code).toBe(0);
    const againResult = JSON.parse(again.out.at(-1)!) as { applied: boolean; outcome: string };
    expect(againResult.applied).toBe(false);
    expect(againResult.outcome).toBe('matched');

    const reference = await cli(['normalize-audio', dir, '--clip', voiceClipId, '--reference', musicClipId, '--json']);
    expect(reference.code).toBe(0);
    const referenceResult = JSON.parse(reference.out.at(-1)!) as { ok: boolean; mode: string; referenceId: string; projectedLufs: number; referenceLufs: number };
    expect(referenceResult.ok).toBe(true);
    expect(referenceResult.mode).toBe('reference');
    expect(referenceResult.referenceId).toBe(musicClipId);
    expect(Math.abs(referenceResult.projectedLufs - referenceResult.referenceLufs)).toBeLessThanOrEqual(1.5);

    const text = await cli(['normalize-audio', dir, '--clip', musicClipId, '--lufs', '-16']);
    expect(text.code).toBe(0);
    expect(text.out.join('\n')).toContain('already within');

    expect((await cli(['normalize-audio', dir, '--clip', musicClipId, '--lufs', '3'])).code).toBe(2);
    expect((await cli(['normalize-audio', dir, '--clip', 'clp_missing', '--lufs', '-16'])).code).toBe(1);
  }, 90_000);
});
