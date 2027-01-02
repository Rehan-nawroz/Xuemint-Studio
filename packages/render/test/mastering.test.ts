import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { parseLoudness, planMaster, renderProject, resolveFfmpeg, type FfmpegPaths, type LoudnessReading } from '../src/index.js';
import { resolveMastering } from '@xuemint/schema';

function run(bin: string, args: string[]): Promise<{ stdout: Buffer; stderr: Buffer }> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 32 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve({ stdout, stderr });
    });
  });
}

async function measure(ffmpeg: string, file: string): Promise<LoudnessReading> {
  const { stderr } = await run(ffmpeg, [
    '-hide_banner',
    '-nostats',
    '-i',
    file,
    '-map',
    '0:a:0',
    '-af',
    'ebur128=peak=true',
    '-f',
    'null',
    '-',
  ]);
  return parseLoudness(stderr.toString('utf8'));
}

function audioProject(withAudio: boolean, seconds = 2): Project {
  return parseProject({
    schemaVersion: 3,
    id: 'prj_master01',
    name: 'Mastering',
    width: 64,
    height: 36,
    fps: 10,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      { id: 'ast_v', kind: 'video', path: seconds === 2 ? 'assets/card.mp4' : `assets/card-${seconds}.mp4`, duration: seconds, width: 64, height: 36 },
      ...(withAudio
        ? [{ id: 'ast_tone', kind: 'audio' as const, path: seconds === 2 ? 'assets/tone.m4a' : `assets/dynamics-${seconds}.m4a`, duration: seconds, width: null, height: null }]
        : []),
    ],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [{ id: 'clp_v', assetId: 'ast_v', start: 0, duration: seconds }],
      },
      ...(withAudio
        ? [
            {
              id: 'trk_a1',
              kind: 'audio' as const,
              clips: [{ id: 'clp_tone', assetId: 'ast_tone', start: 0, duration: seconds }],
            },
          ]
        : []),
    ],
  });
}

function squareProject(): Project {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_square01',
    name: 'Square master',
    width: 64,
    height: 36,
    fps: 10,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      { id: 'ast_v', kind: 'video', path: 'assets/card-10.mp4', duration: 10, width: 64, height: 36 },
      { id: 'ast_square', kind: 'audio', path: 'assets/square.wav', duration: 3, width: null, height: null, hasAudio: true },
    ],
    tracks: [
      { id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_v', assetId: 'ast_v', start: 0, duration: 3 }] },
      { id: 'trk_a1', kind: 'audio', clips: [{ id: 'clp_square', assetId: 'ast_square', start: 0, duration: 3 }] },
    ],
  });
}

let paths: FfmpegPaths;
let dir: string;
let raw: LoudnessReading;

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-master-'));
  await mkdir(join(dir, 'assets'), { recursive: true });
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=64x36:r=10:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'assets', 'card.mp4')]);
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=2', '-af', 'volume=24dB,asoftclip=type=hard:threshold=0.08:output=1', '-c:a', 'aac', '-b:a', '192k', join(dir, 'assets', 'tone.m4a')]);
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=64x36:r=10:d=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'assets', 'card-10.mp4')]);
  await run(paths.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'aevalsrc=0.85*sgn(sin(2*PI*220*t)):s=48000:d=3',
    '-c:a', 'pcm_s16le', join(dir, 'assets', 'square.wav'),
  ]);
  await run(paths.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=5',
    '-f', 'lavfi', '-i', 'sine=frequency=660:sample_rate=48000:duration=5,volume=-9dB',
    '-filter_complex', '[0:a][1:a]concat=n=2:v=0:a=1[a]', '-map', '[a]',
    '-c:a', 'aac', '-b:a', '192k', join(dir, 'assets', 'dynamics-10.m4a'),
  ]);
  const plain = join(dir, 'plain.mp4');
  await renderProject(audioProject(true), { projectDir: dir, outPath: plain });
  raw = await measure(paths.ffmpeg, plain);
}, 120_000);

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('parseLoudness', () => {
  it('reads integrated loudness, loudness range and true peak from an ebur128 summary', () => {
    const stderr = [
      'Summary:',
      '  Integrated loudness:',
      '    I:          -4.2 LUFS',
      '    Threshold: -14.5 LUFS',
      '  Loudness range:',
      '    LRA:         7.3 LU',
      '    Threshold: -24.8 LUFS',
      '    LRA low:   -11.8 LUFS',
      '    LRA high:   -4.5 LUFS',
      '  True peak:',
      '    Peak:        2.8 dBFS',
    ].join('\n');
    expect(parseLoudness(stderr)).toEqual({ lufs: -4.2, lra: 7.3, peak: 2.8 });
  });
});

describe('renderProject mastering', () => {
  it('measures a quiet raw tone without touching it when no mastering is asked for', () => {
    expect(raw.lufs).not.toBeNull();
    expect(raw.lufs!).toBeLessThan(-10);
    expect(raw.lufs!).toBeGreaterThan(-26);
    expect(raw.peak).not.toBeNull();
  });

  it('hits a loudness target above the old -5 LUFS ceiling and keeps the true-peak ceiling', async () => {
    const out = join(dir, 'loud.mp4');
    await renderProject(audioProject(true), { projectDir: dir, outPath: out, loudness: -3.7, truePeak: -1.5 });
    const loud = await measure(paths.ffmpeg, out);
    expect(loud.lufs).not.toBeNull();
    expect(Math.abs(loud.lufs! - -3.7)).toBeLessThanOrEqual(0.5);
    expect(loud.peak).not.toBeNull();
    expect(loud.peak!).toBeLessThanOrEqual(-1.0);
    expect(loud.peak!).toBeGreaterThanOrEqual(-2.5);
  }, 60_000);

  it('applies a master gain above unity and still protects the peaks', async () => {
    const out = join(dir, 'gain.mp4');
    await renderProject(audioProject(true), { projectDir: dir, outPath: out, masterGain: 24 });
    const gained = await measure(paths.ffmpeg, out);
    expect(gained.lufs).not.toBeNull();
    expect(gained.lufs!).toBeGreaterThan(-6.5);
    expect(gained.lufs!).toBeLessThan(-2.5);
    expect(gained.lufs! - raw.lufs!).toBeGreaterThan(15);
    /* The limiter holds the PCM peak at the ceiling; the AAC encode of this heavily clipped tone can still ring up to about 1 dB over it. */
    expect(gained.peak!).toBeLessThanOrEqual(0);
  }, 60_000);

  it('trims the final level with masterGain on top of the loudness target', async () => {
    const out = join(dir, 'trim.mp4');
    await renderProject(audioProject(true), { projectDir: dir, outPath: out, loudness: -14, masterGain: 4 });
    const trimmed = await measure(paths.ffmpeg, out);
    expect(Math.abs(trimmed.lufs! - -10)).toBeLessThanOrEqual(0.5);
  }, 60_000);

  it('settles at the loudest legal level when the loudness target is out of reach under the ceiling', async () => {
    const plan = await planMaster(resolveMastering({ loudness: 0, truePeak: -9 }), {
      project: audioProject(true),
      projectDir: dir,
      ffmpeg: paths.ffmpeg,
    });
    expect(plan).not.toBeNull();
    expect(plan!.passes).toBeLessThanOrEqual(5);
    expect(plan!.finalLufs).not.toBeNull();
    expect(plan!.finalLufs!).toBeLessThan(-8);
    expect(plan!.finalPeak).not.toBeNull();
    expect(plan!.finalPeak!).toBeLessThanOrEqual(-7.0);
  }, 60_000);

  it('renders a deliberately clipped master at the requested hot true peak with a repeatable plan', async () => {
    const film = audioProject(true, 10);
    const out = join(dir, 'clipped.mp4');
    const target = resolveMastering({ loudness: -4, truePeak: 3 });
    const plan = await planMaster(target, {
      project: film,
      projectDir: dir,
      ffmpeg: paths.ffmpeg,
    });
    expect(plan).not.toBeNull();
    expect(plan!.mode).toBe('clip');
    expect(plan!.passes).toBeLessThanOrEqual(9);
    expect(plan!.finalLufs).not.toBeNull();
    expect(Math.abs(plan!.finalLufs! - -4)).toBeLessThanOrEqual(0.5);
    expect(plan!.finalPeak).not.toBeNull();
    expect(Math.abs(plan!.finalPeak! - 3)).toBeLessThanOrEqual(0.3);
    expect(plan!.finalPeak!).toBeGreaterThan(0);

    const again = await planMaster(target, { project: film, projectDir: dir, ffmpeg: paths.ffmpeg });
    expect(again).not.toBeNull();
    expect(again!.passes).toBeLessThanOrEqual(9);
    expect(again!.gainDb).toBeCloseTo(plan!.gainDb, 6);
    expect(again!.ceiling).toBeCloseTo(plan!.ceiling!, 6);
    expect(again!.finalPeak).toBeCloseTo(plan!.finalPeak!, 6);
    expect(again!.finalLufs).toBeCloseTo(plan!.finalLufs!, 6);

    await renderProject(film, { projectDir: dir, outPath: out, loudness: -4, truePeak: 3 });
    const clipped = await measure(paths.ffmpeg, out);
    expect(clipped.peak).not.toBeNull();
    expect(Math.abs(clipped.peak! - 3)).toBeLessThanOrEqual(0.3);
    expect(clipped.peak!).toBeGreaterThan(0);
    expect(Math.abs(clipped.lufs! - -4)).toBeLessThanOrEqual(0.6);
  }, 240_000);

  it('shapes the dynamics to hit a loudness-range target and reports LRA from ebur128', async () => {
    const film = audioProject(true, 10);
    const plan = await planMaster(resolveMastering({ loudness: -20, truePeak: -1.5, loudnessRange: 6 }), {
      project: film,
      projectDir: dir,
      ffmpeg: paths.ffmpeg,
    });
    expect(plan).not.toBeNull();
    expect(plan!.rawLra).not.toBeNull();
    expect(plan!.rawLra!).toBeGreaterThan(8);
    expect(plan!.range).not.toBeNull();
    expect(plan!.range!.ratio).toBeLessThan(1);
    expect(plan!.finalLra).not.toBeNull();
    expect(Math.abs(plan!.finalLra! - 6)).toBeLessThanOrEqual(0.8);
    expect(plan!.finalLra!).toBeLessThan(plan!.rawLra!);
    const out = join(dir, 'ranged.mp4');
    await renderProject(film, { projectDir: dir, outPath: out, loudness: -20, truePeak: -1.5, loudnessRange: 6 });
    const ranged = await measure(paths.ffmpeg, out);
    expect(ranged.lra).not.toBeNull();
    expect(ranged.lra!).toBeLessThan(plan!.rawLra!);
    expect(Math.abs(ranged.lufs! - -20)).toBeLessThanOrEqual(0.8);
  }, 120_000);

  it('trims the limiter ceiling until the AAC true peak clears the requested ceiling on a dense square wave', async () => {
    const film = squareProject();
    const plan = await planMaster(resolveMastering({ loudness: 0, truePeak: -1.5 }), {
      project: film,
      projectDir: dir,
      ffmpeg: paths.ffmpeg,
    });
    expect(plan).not.toBeNull();
    expect(plan!.mode).toBe('limiter');
    expect(plan!.passes).toBeLessThanOrEqual(9);
    expect(plan!.finalPeak).not.toBeNull();
    expect(plan!.finalPeak!).toBeLessThanOrEqual(-1.45);

    const out = join(dir, 'square-master.mp4');
    await renderProject(film, { projectDir: dir, outPath: out, loudness: 0, truePeak: -1.5 });
    const decoded = await measure(paths.ffmpeg, out);
    expect(decoded.peak).not.toBeNull();
    expect(decoded.peak!).toBeLessThanOrEqual(-1.4);
  }, 120_000);

  it('refuses out-of-range mastering values before spawning a render', async () => {
    const bad = join(dir, 'bad.mp4');
    await expect(
      renderProject(audioProject(true), { projectDir: dir, outPath: bad, loudness: 1 }),
    ).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    await expect(
      renderProject(audioProject(true), { projectDir: dir, outPath: bad, truePeak: -12 }),
    ).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    await expect(
      renderProject(audioProject(true), { projectDir: dir, outPath: bad, truePeak: 6.5 }),
    ).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    await expect(
      renderProject(audioProject(true), { projectDir: dir, outPath: bad, masterGain: 30 }),
    ).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    await expect(
      renderProject(audioProject(true), { projectDir: dir, outPath: bad, loudnessRange: 31 }),
    ).rejects.toMatchObject({ code: 'INVALID_ARGS' });
  });

  it('renders the AAC stream at the requested sample rate while keeping duration and loudness', async () => {
    const probeRate = async (file: string): Promise<number> => {
      const { stdout } = await run(paths.ffprobe, [
        '-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=sample_rate', '-of', 'csv=p=0', file,
      ]);
      return Number(stdout.toString('utf8').trim());
    };
    const plainOut = join(dir, 'rate-plain.mp4');
    await renderProject(audioProject(true), { projectDir: dir, outPath: plainOut });
    expect(await probeRate(plainOut)).toBe(48000);
    const lowOut = join(dir, 'rate-44100.mp4');
    const lowResult = await renderProject(audioProject(true), { projectDir: dir, outPath: lowOut, sampleRate: 44100 });
    expect(lowResult.frames).toBe(20);
    expect(await probeRate(lowOut)).toBe(44100);
    const lowLoud = await measure(paths.ffmpeg, lowOut);
    expect(lowLoud.lufs).not.toBeNull();
    expect(Math.abs(lowLoud.lufs! - raw.lufs!)).toBeLessThan(0.3);
    const masteredOut = join(dir, 'rate-master.mp4');
    await renderProject(audioProject(true), { projectDir: dir, outPath: masteredOut, sampleRate: 44100, loudness: -14, truePeak: -1.5 });
    expect(await probeRate(masteredOut)).toBe(44100);
    const masteredLoud = await measure(paths.ffmpeg, masteredOut);
    expect(Math.abs(masteredLoud.lufs! - -14)).toBeLessThanOrEqual(0.5);
    const highOut = join(dir, 'rate-96000.mp4');
    await renderProject(audioProject(true), { projectDir: dir, outPath: highOut, sampleRate: 96000 });
    expect(await probeRate(highOut)).toBe(96000);
  }, 120_000);

  it('refuses a sample rate it does not support before spawning a render', async () => {
    const bad = join(dir, 'bad-rate.mp4');
    await expect(
      renderProject(audioProject(true), { projectDir: dir, outPath: bad, sampleRate: 22050 }),
    ).rejects.toMatchObject({ code: 'INVALID_ARGS' });
  });

  it('renders a silent film with a loudness target without failing', async () => {
    const out = join(dir, 'silent.mp4');
    const result = await renderProject(audioProject(false), { projectDir: dir, outPath: out, loudness: -14 });
    expect(result.frames).toBe(20);
  }, 60_000);
});

