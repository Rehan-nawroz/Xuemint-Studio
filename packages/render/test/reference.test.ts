import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  compareToReference,
  detectCuts,
  findCutPeaks,
  findWeakStretches,
  matchReferenceShot,
  meanAbsDiff,
  pearsonCorrelation,
  resolveFfmpeg,
} from '../src/index.js';

const execFileAsync = promisify(execFile);

describe('reference math helpers', () => {
  it('scores identical frames 1, inverted frames -1, and flat vs textured 0', () => {
    const a = new Uint8Array([10, 40, 120, 200, 250]);
    const inv = new Uint8Array(a.map((v) => 255 - v));
    const flat = new Uint8Array([100, 100, 100, 100, 100]);
    expect(pearsonCorrelation(a, a)).toBeCloseTo(1, 6);
    expect(pearsonCorrelation(a, inv)).toBeCloseTo(-1, 6);
    expect(pearsonCorrelation(flat, flat)).toBeCloseTo(1, 6);
    expect(pearsonCorrelation(flat, a)).toBeCloseTo(0, 6);
    expect(meanAbsDiff(a, a)).toBe(0);
    expect(meanAbsDiff(new Uint8Array([0, 10]), new Uint8Array([10, 20]))).toBe(10);
  });

  it('finds local cut peaks respecting minGap', () => {
    const diffs = [1, 2, 40, 25, 2, 1, 30, 50, 3, 1];
    const peaks = findCutPeaks(diffs, 10, 0, { threshold: 20, minGap: 0.2 });
    expect(peaks).toEqual([
      { t: 0.3, diff: 40 },
      { t: 0.8, diff: 50 },
    ]);
  });

  it('groups weak correlation stretches sorted by lowest mean', () => {
    const samples = [
      { t: 0, corr: 0.9 },
      { t: 0.5, corr: 0.3 },
      { t: 1.0, corr: 0.2 },
      { t: 1.5, corr: 0.95 },
      { t: 2.0, corr: -0.1 },
    ];
    const stretches = findWeakStretches(samples, 0.5, 2);
    expect(stretches).toEqual([
      { start: 2, end: 2.5, meanCorr: -0.1, minCorr: -0.1 },
      { start: 0.5, end: 1.5, meanCorr: 0.25, minCorr: 0.2 },
    ]);
  });
});

describe('reference comparison (real ffmpeg)', () => {
  let dir = '';
  let refPath = '';
  let samePath = '';
  let diffPath = '';

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'xuemint-ref-'));
    const { ffmpeg } = await resolveFfmpeg();
    refPath = join(dir, 'ref.mp4');
    samePath = join(dir, 'same.mp4');
    diffPath = join(dir, 'diff.mp4');

    /* 2 s film with a hard cut at 1.0 s: smptebars | testsrc2. */
    const mk = async (out: string, filter: string) => {
      await execFileAsync(ffmpeg, [
        '-y',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        filter,
        '-pix_fmt',
        'yuv420p',
        '-c:v',
        'mpeg4',
        '-q:v',
        '4',
        out,
      ]);
    };
    await mk(refPath, 'smptebars=s=160x120:r=20:d=1[a];testsrc2=s=160x120:r=20:d=1[b];[a][b]concat=n=2:v=1:a=0');
    await mk(samePath, 'smptebars=s=160x120:r=20:d=1[a];testsrc2=s=160x120:r=20:d=1[b];[a][b]concat=n=2:v=1:a=0');
    await mk(diffPath, 'testsrc2=s=160x120:r=20:d=1[a];smptebars=s=160x120:r=20:d=1[b];[a][b]concat=n=2:v=1:a=0');
  }, 30_000);

  afterAll(async () => {
    if (dir !== '') await rm(dir, { recursive: true, force: true });
  });

  it('scores an identical render near 1.0 and a swapped render low', async () => {
    const match = await compareToReference({ file: samePath, reference: refPath, fps: 10 });
    expect(match.mean).toBeGreaterThan(0.95);
    expect(match.min).toBeGreaterThan(0.9);
    expect(match.worst).toEqual([]);
    expect(Math.abs(match.durationDiff)).toBeLessThan(0.1);

    const mismatch = await compareToReference({ file: diffPath, reference: refPath, fps: 10 });
    expect(mismatch.mean).toBeLessThan(0.5);
    expect(mismatch.worst.length).toBeGreaterThan(0);
  }, 30_000);

  it('detects the hard cut near 1.0 s', async () => {
    const report = await detectCuts({ file: refPath, fps: 20, threshold: 20, minGap: 0.2 });
    expect(report.cuts.length).toBe(1);
    expect(Math.abs(report.cuts[0]!.t - 1.0)).toBeLessThanOrEqual(0.1);
  }, 30_000);

  it('matches a reference timestamp to its corresponding source timestamp', async () => {
    /* ref at 1.4 s is testsrc2 at 0.4 s; in diffPath testsrc2 starts at 0.0 s -> sourceAt ~ 0.4 s. */
    const found = await matchReferenceShot({ reference: refPath, source: diffPath, at: 1.4, fps: 4 });
    expect(found.correlation).toBeGreaterThan(0.8);
    expect(Math.abs(found.sourceAt - 0.4)).toBeLessThanOrEqual(0.2);
  }, 30_000);
});
