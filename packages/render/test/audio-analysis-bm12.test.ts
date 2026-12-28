import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { analyzeAudio, detectSections, levellerKeyframes, levellerPoints, resolveFfmpeg } from '../src/index.js';

const execFileAsync = promisify(execFile);

describe('BM12 audio sections and leveller', () => {
  let dir = '';
  let sectionsPath = '';
  let unevenPath = '';

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'xuemint-audio-analysis-'));
    const { ffmpeg } = await resolveFfmpeg();
    sectionsPath = join(dir, 'sections.wav');
    unevenPath = join(dir, 'uneven.wav');
    await execFileAsync(ffmpeg, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'aevalsrc=0.4*sin(2*PI*220*t)+0.3*sin(2*PI*330*t):d=8:s=22050[a];aevalsrc=0.4*sin(2*PI*523.25*t)+0.3*sin(2*PI*659.25*t):d=8:s=22050[b];[a][b]concat=n=2:v=0:a=1',
      sectionsPath,
    ]);
    await execFileAsync(ffmpeg, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'aevalsrc=0.05*sin(2*PI*440*t):d=8:s=22050[a];aevalsrc=0.6*sin(2*PI*440*t):d=8:s=22050[b];[a][b]concat=n=2:v=0:a=1',
      unevenPath,
    ]);
  }, 60_000);

  afterAll(async () => {
    if (dir !== '') await rm(dir, { recursive: true, force: true });
  });

  it('detects a section boundary where the music changes and labels the sections', async () => {
    const report = await detectSections(sectionsPath, { minSeconds: 4, snap: false });
    expect(report.duration).toBeGreaterThan(15.5);
    expect(report.duration).toBeLessThan(16.5);
    expect(report.spans).toHaveLength(2);
    expect(report.spans[0]!.label).toBe('A');
    expect(report.spans[1]!.label).toBe('B');
    expect(Math.abs(report.spans[1]!.start - 8)).toBeLessThanOrEqual(1);
    expect(report.spans[0]!.end).toBe(report.spans[1]!.start);
    expect(report.spans[1]!.end).toBeCloseTo(report.duration, 1);
  }, 30_000);

  it('returns one section when the minimum length is longer than half the clip', async () => {
    const report = await detectSections(sectionsPath, { minSeconds: 10, snap: false });
    expect(report.spans).toEqual([{ start: 0, end: report.duration, label: 'A' }]);
  }, 30_000);

  it('lifts quiet passages and leaves loud ones alone in the leveller', async () => {
    const report = await levellerPoints(unevenPath, { strength: 0.5 });
    expect(report.points.length).toBeGreaterThan(5);
    expect(report.summary).toContain('lifting quiet parts');
    const quiet = report.points.filter((point) => point.t > 0.5 && point.t < 7.5);
    const loud = report.points.filter((point) => point.t > 11.5 && point.t < 15.5);
    expect(quiet.length).toBeGreaterThan(0);
    expect(quiet.every((point) => point.v > 3)).toBe(true);
    expect(loud.every((point) => Math.abs(point.v) < 0.5)).toBe(true);

    const keys = levellerKeyframes(report.points, 16);
    expect(keys.length).toBeGreaterThan(5);
    expect(keys[0]!.at).toBe(0);
    expect(keys.at(-1)!.at).toBe(16);
    expect(keys.every((key) => key.value >= 0.01 && key.value <= 4)).toBe(true);
    const quietKeys = keys.filter((key) => key.at > 0.5 && key.at < 7.5);
    expect(quietKeys.every((key) => key.value > 1.4)).toBe(true);
    const loudKeys = keys.filter((key) => key.at > 11.5 && key.at < 15.5);
    expect(loudKeys.every((key) => key.value <= 1.05)).toBe(true);
  }, 30_000);

  it('reports nothing to do on an already even track', async () => {
    const report = await levellerPoints(sectionsPath, { strength: 0.5 });
    expect(report.points).toEqual([]);
    expect(report.summary).toBe('Already even: nothing to do');
    expect(levellerKeyframes([], 16)).toEqual([]);
  }, 30_000);

  it('analyses tempo, sections and loudness in one call', async () => {
    const report = await analyzeAudio(sectionsPath, { minSeconds: 4, snap: false });
    expect(report.duration).toBeGreaterThan(15.5);
    expect(report.sections).toHaveLength(2);
    expect(report.loudness.peakDb).toBeLessThan(0);
    expect(report.loudness.rmsDb).toBeLessThan(report.loudness.peakDb);
    expect(report.loudness.crestDb).toBeCloseTo(report.loudness.peakDb - report.loudness.rmsDb, 1);
    expect(Array.isArray(report.beats)).toBe(true);
    expect(Array.isArray(report.onsets)).toBe(true);
  }, 30_000);
});
