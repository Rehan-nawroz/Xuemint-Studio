import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { analyzeRhythm, medianInterval, resolveFfmpeg, snapper, tempoOf } from '../src/index.js';

const execFileAsync = promisify(execFile);

describe('rhythm analysis and snapper', () => {
  let dir = '';
  let clicksPath = '';
  let tonePath = '';

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'xuemint-rhythm-'));
    const { ffmpeg } = await resolveFfmpeg();
    clicksPath = join(dir, 'clicks.wav');
    tonePath = join(dir, 'tone.wav');
    /* 120 BPM clicks (every 0.5 s), with a low accent every fourth beat (every 2 s). */
    await execFileAsync(ffmpeg, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'aevalsrc=0.8*exp(-60*mod(t\\,0.5))*sin(2*PI*if(eq(mod(floor(t*2+0.001)\\,4)\\,0)\\,110\\,440)*t):d=12:s=22050',
      clicksPath,
    ]);
    await execFileAsync(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=8:sample_rate=22050', tonePath]);
  }, 60_000);

  afterAll(async () => {
    if (dir !== '') await rm(dir, { recursive: true, force: true });
  });

  it('snaps times to measured ones within a tolerance and reports how far they moved', () => {
    const onBeat = snapper([0.5, 1.0, 1.5], 0.1, 'signal beats');
    expect(onBeat.snap(0.53)).toBe(0.5);
    expect(onBeat.snap(1.45)).toBe(1.5);
    expect(onBeat.snap(2.0)).toBe(2.0);
    const report = onBeat.report();
    expect(report.reference).toBe('signal beats');
    expect(report.toleranceMs).toBe(100);
    expect(report.snapped).toBe(2);
    expect(report.unsnapped).toEqual([2.0]);
    expect(report.medianShiftMs).toBe(50);
    const empty = snapper([], 0.1, 'none');
    expect(empty.snap(1.23)).toBe(1.23);
    expect(empty.report().medianShiftMs).toBeNull();
  });

  it('derives a tempo value and curve from beat times', () => {
    const times = Array.from({ length: 13 }, (_, i) => Number((i * 0.5).toFixed(3)));
    const tempo = tempoOf(times);
    expect(tempo.value).toBe(120);
    expect(tempo.curve.length).toBeGreaterThanOrEqual(2);
    expect(tempo.curve.every((point) => point.bpm === 120)).toBe(true);
    expect(tempoOf([]).value).toBeNull();
    expect(tempoOf([1]).value).toBeNull();
    expect(medianInterval([0, 0.5, 1.0, 1.5])).toBe(0.5);
    expect(medianInterval([1])).toBeNull();
  });

  it('finds 120 BPM beats, 4/4 downbeats and a tempo curve in a click track', async () => {
    const report = await analyzeRhythm(clicksPath);
    expect(report.bpm).toBe(120);
    expect(report.beats.reason).toBeUndefined();
    expect(report.beats.confidence).toBeGreaterThan(0.5);
    expect(report.beats.times.length).toBeGreaterThanOrEqual(20);
    for (const beat of report.beats.times.slice(0, 16)) {
      const nearest = Math.min(...Array.from({ length: 24 }, (_, k) => Math.abs(beat - k * 0.5)));
      expect(nearest).toBeLessThan(0.03);
    }
    expect(report.downbeats.meter).toBe(4);
    expect(report.downbeats.times.length).toBeGreaterThanOrEqual(4);
    for (const downbeat of report.downbeats.times) {
      const nearest = Math.min(...Array.from({ length: 6 }, (_, k) => Math.abs(downbeat - k * 2)));
      expect(nearest).toBeLessThan(0.05);
    }
    expect(report.tempo.value).toBe(120);
    expect(report.tempo.curve.length).toBeGreaterThanOrEqual(2);
    expect(report.tempo.curve.every((point) => point.bpm === 120)).toBe(true);
  }, 30_000);

  it('reports no steady beat for a steady tone and shifts times onto the source clock window', async () => {
    const tone = await analyzeRhythm(tonePath);
    expect(tone.bpm).toBeNull();
    expect(tone.beats.times).toEqual([]);
    expect(tone.beats.reason).toBeDefined();
    expect(tone.downbeats.meter).toBeNull();

    const windowed = await analyzeRhythm(clicksPath, { start: 2, end: 10 });
    expect(windowed.start).toBe(2);
    expect(windowed.duration).toBeGreaterThan(7.5);
    expect(windowed.bpm).toBe(120);
    expect(windowed.beats.times.every((time) => time >= 1.9 && time <= 10.1)).toBe(true);
    expect(windowed.tempo.curve[0]!.t).toBeGreaterThanOrEqual(2);
  }, 30_000);
});
