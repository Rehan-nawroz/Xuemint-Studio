import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { detectBeats, estimateTempo, pickOnsets, spectralFlux } from '../src/index.js';

const RATE = 44100;

/** Mono 16-bit WAV of decaying 1 kHz clicks at the given times (seconds). */
function clickWav(duration: number, times: number[], rate = RATE): Buffer {
  const samples = new Int16Array(Math.round(duration * rate));
  for (const at of times) {
    const start = Math.round(at * rate);
    for (let i = 0; i < Math.round(0.04 * rate); i += 1) {
      const t = i / rate;
      const value = Math.sin(2 * Math.PI * 1000 * t) * Math.exp(-t / 0.008) * 0.8;
      const index = start + i;
      if (index >= 0 && index < samples.length) samples[index] = Math.round(Math.max(-1, Math.min(1, value)) * 32767);
    }
  }
  const bytes = Buffer.alloc(44 + samples.length * 2);
  bytes.write('RIFF', 0, 'ascii');
  bytes.writeUInt32LE(36 + samples.length * 2, 4);
  bytes.write('WAVE', 8, 'ascii');
  bytes.write('fmt ', 12, 'ascii');
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(rate, 24);
  bytes.writeUInt32LE(rate * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36, 'ascii');
  bytes.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i += 1) bytes.writeInt16LE(samples[i]!, 44 + i * 2);
  return bytes;
}

/** Mono 16-bit WAV of a steady 440 Hz tone (no pulse). */
function toneWav(duration: number, rate = RATE): Buffer {
  const samples = new Int16Array(Math.round(duration * rate));
  for (let i = 0; i < samples.length; i += 1) {
    samples[i] = Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 0.4 * 32767);
  }
  const bytes = Buffer.alloc(44 + samples.length * 2);
  bytes.write('RIFF', 0, 'ascii');
  bytes.writeUInt32LE(36 + samples.length * 2, 4);
  bytes.write('WAVE', 8, 'ascii');
  bytes.write('fmt ', 12, 'ascii');
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(rate, 24);
  bytes.writeUInt32LE(rate * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36, 'ascii');
  bytes.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i += 1) bytes.writeInt16LE(samples[i]!, 44 + i * 2);
  return bytes;
}

/** Mono 16-bit WAV of a 440 Hz tone that is quiet for the first second and loud for the second. */
function swellWav(rate = RATE): Buffer {
  const samples = new Int16Array(Math.round(2 * rate));
  for (let i = 0; i < samples.length; i += 1) {
    const t = i / rate;
    const gain = t < 1 ? 0.1 : 0.8;
    samples[i] = Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * gain * 32767);
  }
  const bytes = Buffer.alloc(44 + samples.length * 2);
  bytes.write('RIFF', 0, 'ascii');
  bytes.writeUInt32LE(36 + samples.length * 2, 4);
  bytes.write('WAVE', 8, 'ascii');
  bytes.write('fmt ', 12, 'ascii');
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(rate, 24);
  bytes.writeUInt32LE(rate * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36, 'ascii');
  bytes.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i += 1) bytes.writeInt16LE(samples[i]!, 44 + i * 2);
  return bytes;
}

describe('beat helpers', () => {
  it('finds an onset at the start of a sharp pulse train', () => {
    /* A 2 Hz pulse train over 4 seconds: 8 beats, 10 ms frames. */
    const frames = 400;
    const flux = new Array<number>(frames).fill(0);
    for (let beat = 0; beat < 8; beat += 1) {
      const at = Math.round(beat * 50);
      if (at < frames) flux[at] = 10;
    }
    const onsets = pickOnsets(flux);
    expect(onsets.length).toBeGreaterThanOrEqual(7);
    const tempo = estimateTempo(flux);
    expect(tempo.bpm).not.toBeNull();
    expect(tempo.bpm!).toBeGreaterThan(119);
    expect(tempo.bpm!).toBeLessThan(121);
    expect(Array.from(spectralFlux(new Float32Array(0)))).toEqual([]);
  });

  it('reports no tempo for a flat envelope', () => {
    expect(estimateTempo(new Array<number>(400).fill(0)).bpm).toBeNull();
    expect(pickOnsets(new Array<number>(400).fill(0))).toEqual([]);
  });
});

describe('detectBeats', () => {
  let root: string;
  const click = (bpm: number, duration = 8) => {
    const interval = 60 / bpm;
    const times: number[] = [];
    for (let t = 0.25; t < duration - 0.1; t += interval) times.push(t);
    return { wav: clickWav(duration, times), times };
  };

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'xuemint beats '));
    const twelve = click(120);
    await writeFile(join(root, 'click-120.wav'), twelve.wav);
    await writeFile(join(root, 'click-90.wav'), click(90).wav);
    await writeFile(join(root, 'silence.wav'), clickWav(4, []));
    await writeFile(join(root, 'tone.wav'), toneWav(4));
    await writeFile(join(root, 'swell.wav'), swellWav());
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('finds a 120 BPM pulse and lands the beats on the clicks', async () => {
    const report = await detectBeats({ file: join(root, 'click-120.wav') });
    expect(report.bpm).not.toBeNull();
    expect(report.bpm!).toBeGreaterThan(117.5);
    expect(report.bpm!).toBeLessThan(122.5);
    expect(report.beatInterval).toBeCloseTo(60 / report.bpm!, 3);
    expect(report.duration).toBeCloseTo(8, 1);
    const expected: number[] = [];
    for (let t = 0.25; t < 7.9; t += 0.5) expected.push(t);
    /* Every expected click has a beat within 30 ms, and no beat is far from a click. */
    for (const t of expected) {
      const near = Math.min(...report.beats.map((beat) => Math.abs(beat - t)));
      expect(near).toBeLessThan(0.03);
    }
    for (const beat of report.beats) {
      const near = Math.min(...expected.map((t) => Math.abs(beat - t)));
      expect(near).toBeLessThan(0.03);
    }
    expect(report.beats.length).toBeGreaterThanOrEqual(expected.length - 1);
    for (let i = 1; i < report.beats.length; i += 1) expect(report.beats[i]!).toBeGreaterThan(report.beats[i - 1]!);
    expect(Math.min(...report.onsets)).toBeGreaterThan(0.2);
    expect(report.onsets.length).toBeGreaterThanOrEqual(expected.length - 1);
  });

  it('finds a 90 BPM pulse', async () => {
    const report = await detectBeats({ file: join(root, 'click-90.wav') });
    expect(report.bpm).not.toBeNull();
    expect(report.bpm!).toBeGreaterThan(87);
    expect(report.bpm!).toBeLessThan(93);
    expect(report.beats.length).toBeGreaterThanOrEqual(10);
  });

  it('keeps source-clock times over a window', async () => {
    const full = await detectBeats({ file: join(root, 'click-120.wav') });
    const window = await detectBeats({ file: join(root, 'click-120.wav'), start: 2, end: 5 });
    expect(window.start).toBe(2);
    expect(window.end).toBe(5);
    expect(window.duration).toBeCloseTo(3, 3);
    expect(window.bpm!).toBeGreaterThan(117.5);
    expect(window.bpm!).toBeLessThan(122.5);
    expect(window.beats.length).toBeGreaterThanOrEqual(5);
    for (const beat of window.beats) {
      expect(beat).toBeGreaterThanOrEqual(1.9);
      expect(beat).toBeLessThanOrEqual(5.05);
      const nearFull = Math.min(...full.beats.map((other) => Math.abs(other - beat)));
      expect(nearFull).toBeLessThan(0.04);
    }
  });

  it('reports no pulse for silence or a steady tone', async () => {
    for (const name of ['silence.wav', 'tone.wav']) {
      const report = await detectBeats({ file: join(root, name) });
      expect(report.bpm).toBeNull();
      expect(report.beatInterval).toBeNull();
      expect(report.beats).toEqual([]);
    }
  });

  it('computes a normalised energy envelope when asked', async () => {
    const plain = await detectBeats({ file: join(root, 'swell.wav') });
    expect(plain.energy).toBeUndefined();
    const report = await detectBeats({ file: join(root, 'swell.wav'), energy: true });
    const energy = report.energy!;
    expect(energy.start).toBe(0);
    expect(energy.hop).toBe(0.05);
    expect(energy.values.length).toBe(40);
    expect(Math.max(...energy.values)).toBe(1);
    expect(Math.max(...energy.values.slice(2, 18))).toBeLessThan(0.2);
    expect(Math.min(...energy.values.slice(22, 38))).toBeGreaterThan(0.8);
    const windowed = await detectBeats({ file: join(root, 'swell.wav'), start: 1, end: 2, energy: true });
    expect(windowed.energy!.start).toBe(1);
    expect(windowed.energy!.values.length).toBe(20);
    expect(Math.min(...windowed.energy!.values)).toBeGreaterThan(0.8);
    await expect(detectBeats({ file: join(root, 'swell.wav'), energy: true, energyHop: 0.001 })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
  });

  it('refuses bad ranges and unreadable audio', async () => {
    await expect(detectBeats({ file: join(root, 'click-120.wav'), start: -1 })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    await expect(detectBeats({ file: join(root, 'click-120.wav'), start: 3, end: 2 })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    await expect(detectBeats({ file: join(root, 'click-120.wav'), minBpm: 10 })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    await expect(detectBeats({ file: join(root, 'click-120.wav'), threshold: 9 })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    await expect(detectBeats({ file: join(root, 'click-120.wav'), minGap: 0 })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    await expect(detectBeats({ file: join(root, 'missing.wav') })).rejects.toMatchObject({ code: 'ASSET_UNREADABLE' });
  });
});
