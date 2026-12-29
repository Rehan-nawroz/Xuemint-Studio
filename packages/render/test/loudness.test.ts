import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_TARGET_LUFS,
  MAX_AUDIO_GAIN_DB,
  NORMALIZE_TRUE_PEAK_CEILING_DBFS,
  absoluteLoudnessPlan,
  absoluteOutcome,
  audioNormalizationPlan,
  gainDb,
  measureLoudness,
  parseEbur128Summary,
  resolveFfmpeg,
} from '../src/index.js';

const execFileAsync = promisify(execFile);

const SUMMARY = `[Parsed_ebur128_0 @ 000001] Summary:

  Integrated loudness:
    I:         -6.9 LUFS
    Threshold: -17.0 LUFS

  Loudness range:
    LRA:         0.0 LU
    Threshold: -27.0 LUFS
    LRA low:     -6.9 LUFS
    LRA high:    -6.9 LUFS

  True peak:
    Peak:       -6.0 dBFS
`;

describe('loudness measurement and normalisation plans', () => {
  let dir = '';
  let loudPath = '';
  let splitPath = '';

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'xuemint-loudness-'));
    const { ffmpeg } = await resolveFfmpeg();
    loudPath = join(dir, 'loud.wav');
    splitPath = join(dir, 'split.wav');
    await execFileAsync(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2:sample_rate=48000', '-af', 'volume=6dB', loudPath]);
    await execFileAsync(ffmpeg, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'aevalsrc=0.02*sin(2*PI*440*t):d=2:s=48000[a];aevalsrc=0.5*sin(2*PI*440*t):d=2:s=48000[b];[a][b]concat=n=2:v=0:a=1',
      splitPath,
    ]);
  }, 60_000);

  afterAll(async () => {
    if (dir !== '') await rm(dir, { recursive: true, force: true });
  });

  it('parses the final EBU R128 summary and converts volumes to dB', () => {
    expect(parseEbur128Summary(SUMMARY)).toEqual({ integratedLufs: -6.9, truePeakDbfs: -6 });
    expect(() => parseEbur128Summary('no summary here')).toThrow(/integrated loudness/);
    expect(() => parseEbur128Summary('Summary:\n I: -12.0 LUFS')).toThrow(/true peak/);
    expect(gainDb(1)).toBe(0);
    expect(gainDb(2)).toBeCloseTo(6.0206, 3);
    expect(gainDb(0)).toBe(Number.NEGATIVE_INFINITY);
    expect(DEFAULT_TARGET_LUFS).toBe(-16);
    expect(MAX_AUDIO_GAIN_DB).toBe(12);
    expect(NORMALIZE_TRUE_PEAK_CEILING_DBFS).toBe(-1.5);
  });

  it('plans an absolute gain within the authoring and true-peak ceilings', () => {
    const normal = absoluteLoudnessPlan({ id: 'clp_a', volume: 1, integratedLufs: -22, truePeakDbfs: -12 }, -16);
    expect(normal.gainDb).toBeCloseTo(6, 5);
    expect(normal.changeDb).toBeCloseTo(6, 5);
    expect(normal.volume).toBeCloseTo(10 ** (6 / 20), 5);
    expect(normal.projectedLufs).toBeCloseTo(-16, 5);
    expect(normal.projectedTruePeakDbfs).toBeCloseTo(-6, 5);
    expect(normal.limitedBy).toBeNull();
    expect(normal.targetLufs).toBe(-16);

    const defaultTarget = absoluteLoudnessPlan({ id: 'clp_b', volume: 1, integratedLufs: -10, truePeakDbfs: -8 });
    expect(defaultTarget.targetLufs).toBe(-16);
    expect(defaultTarget.gainDb).toBeCloseTo(-6, 5);

    const gainCeiling = absoluteLoudnessPlan({ id: 'clp_c', volume: 1, integratedLufs: -40, truePeakDbfs: -30 }, -16);
    expect(gainCeiling.limitedBy).toBe('gain-ceiling');
    expect(gainCeiling.gainDb).toBe(12);
    expect(gainCeiling.volume).toBeCloseTo(10 ** (12 / 20), 5);
    expect(gainCeiling.projectedLufs).toBeCloseTo(-28, 5);

    const truePeak = absoluteLoudnessPlan({ id: 'clp_d', volume: 1, integratedLufs: -22, truePeakDbfs: -4 }, -16);
    expect(truePeak.limitedBy).toBe('true-peak');
    expect(truePeak.gainDb).toBeCloseTo(2.5, 5);
    expect(truePeak.projectedTruePeakDbfs).toBeCloseTo(-1.5, 5);
    expect(truePeak.projectedLufs).toBeCloseTo(-19.5, 5);

    const held = absoluteLoudnessPlan({ id: 'clp_e', volume: 1, integratedLufs: -22, truePeakDbfs: -1 }, -16);
    expect(held.limitedBy).toBe('true-peak');
    expect(held.gainDb).toBe(0);
    expect(held.changeDb).toBe(0);

    expect(() => absoluteLoudnessPlan({ id: 'clp_f', volume: 1, integratedLufs: -80, truePeakDbfs: -80 }, -16)).toThrow(/silent/);
  });

  it('matches a reference clip and reports whether the gain moved enough', () => {
    const plan = audioNormalizationPlan(
      { id: 'clp_ref', volume: 1, integratedLufs: -14, truePeakDbfs: -2 },
      { id: 'clp_t', volume: 0.5, integratedLufs: -20, truePeakDbfs: -10 },
    );
    expect(plan.referenceId).toBe('clp_ref');
    expect(plan.targetId).toBe('clp_t');
    expect(plan.referenceLufs).toBeCloseTo(-14, 5);
    expect(plan.targetLufs).toBeCloseTo(-20 + gainDb(0.5), 5);
    expect(plan.gainDb).toBeCloseTo(6, 5);
    expect(plan.changeDb).toBeCloseTo(6 - gainDb(0.5), 5);
    expect(plan.volume).toBeCloseTo(10 ** (6 / 20), 5);
    expect(plan.projectedLufs).toBeCloseTo(-14, 5);
    expect(plan.projectedTruePeakDbfs).toBeCloseTo(-4, 5);
    expect(plan.limitedBy).toBeNull();
    expect(() => audioNormalizationPlan({ id: 'r', volume: 0, integratedLufs: -14, truePeakDbfs: -2 }, { id: 't', volume: 1, integratedLufs: -20, truePeakDbfs: -10 })).toThrow(/Muted/);

    const matched = absoluteLoudnessPlan({ id: 'clp_m', volume: 1, integratedLufs: -16, truePeakDbfs: -6 }, -16);
    expect(absoluteOutcome(matched, 0.5)).toBe('matched');
    const changed = absoluteLoudnessPlan({ id: 'clp_n', volume: 1, integratedLufs: -22, truePeakDbfs: -12 }, -16);
    expect(absoluteOutcome(changed, 0.5)).toBe('change');
    const held = absoluteLoudnessPlan({ id: 'clp_o', volume: 10 ** (2.5 / 20), integratedLufs: -22, truePeakDbfs: -4 }, -16);
    expect(held.limitedBy).toBe('true-peak');
    expect(held.changeDb).toBeCloseTo(0, 5);
    expect(absoluteOutcome(held, 0.5)).toBe('held');
  });

  it('measures a real file and a played window with ffmpeg ebur128', async () => {
    const loud = await measureLoudness(loudPath);
    expect(loud.integratedLufs).toBeLessThan(-8);
    expect(loud.integratedLufs).toBeGreaterThan(-18);
    expect(loud.truePeakDbfs).toBeLessThan(-6);
    expect(loud.truePeakDbfs).toBeGreaterThan(-18);

    const whole = await measureLoudness(splitPath);
    const quiet = await measureLoudness(splitPath, { start: 0, end: 2 });
    const loudHalf = await measureLoudness(splitPath, { start: 2, end: 4 });
    expect(quiet.integratedLufs).toBeLessThan(loudHalf.integratedLufs - 10);
    expect(whole.integratedLufs).toBeGreaterThan(quiet.integratedLufs);
    expect(whole.integratedLufs).toBeLessThanOrEqual(loudHalf.integratedLufs + 0.5);
  }, 30_000);
});
