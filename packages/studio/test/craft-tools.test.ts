import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ProjectStore } from '@xuemint/core';
import { probeMedia } from '@xuemint/render';
import { craftTools, synthesizeScore } from '../src/chat/craft-tools.js';
import { makeClip } from './media-fixtures.js';

let dir: string;
let store: ProjectStore;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'xuemint-craft-tools-'));
  store = await ProjectStore.open(dir, { create: true, name: 'Craft Test', probe: probeMedia });
});

afterEach(async () => {
  await store.close();
  await rm(dir, { recursive: true, force: true });
});

describe('synthesizeScore', () => {
  it('renders a valid stereo 48 kHz 16-bit WAV with -1.5 dBFS headroom and cues', () => {
    const { wav, peakDbfs, rmsDbfs } = synthesizeScore({
      duration: 4,
      bpm: 120,
      key: 'C',
      mood: 'warm-pulse',
      cues: [
        { at: 0.2, kind: 'hit' },
        { at: 1.0, kind: 'whoosh' },
        { at: 1.5, kind: 'type' },
        { at: 2.2, kind: 'click' },
        { at: 3.0, kind: 'riser' },
        { at: 3.1, kind: 'chime' },
      ],
    });
    expect(wav.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(wav.subarray(8, 12).toString('ascii')).toBe('WAVE');
    expect(wav.readUInt16LE(22)).toBe(2); /* stereo */
    expect(wav.readUInt32LE(24)).toBe(48_000);
    expect(peakDbfs).toBeLessThanOrEqual(-1.2);
    expect(peakDbfs).toBeGreaterThan(-2.5);
    expect(rmsDbfs).toBeGreaterThan(-26);
  });
});

describe('craftTools', () => {
  it('synthesizes, imports, and stages a score via motion_score', async () => {
    const tools = craftTools({ storeFor: async () => store });
    const score = tools.find((tool) => tool.name === 'motion_score')!;
    const result = await score.run({
      project: dir,
      duration: 3,
      bpm: 116,
      key: 'D',
      mood: 'kinetic-groove',
      cues: [{ at: 0.5, kind: 'drop' }, { at: 2.0, kind: 'chime' }],
      name: 'promo-score.wav',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const data = result.data as Record<string, unknown>;
    expect(data.assetId).toMatch(/^ast_/);
    expect(data.publicPath).toBe('audio/promo-score.wav');
    expect(data.cueCount).toBe(2);
    expect(Number(data.peakDbfs)).toBeLessThanOrEqual(-1.2);
    await expect(stat(join(dir, 'motion', 'public', 'audio', 'promo-score.wav'))).resolves.toMatchObject({
      size: expect.any(Number),
    });
    expect(store.read().assets.some((asset) => asset.id === data.assetId)).toBe(true);
  });

  it('inspects a rendered video with film_inspect, measures frames, writes a sheet, and flags missing audio', async () => {
    await mkdir(join(dir, 'out'), { recursive: true });
    const clipPath = join(dir, 'out', 'sample.mp4');
    await makeClip(clipPath, 'video');

    const tools = craftTools({ storeFor: async () => store });
    const inspect = tools.find((tool) => tool.name === 'film_inspect')!;
    const result = await inspect.run({ project: dir, file: 'out/sample.mp4', times: [0.04, 0.5, 0.9] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const data = result.data as {
      decodeOk: boolean;
      width: number;
      height: number;
      audio: { present: boolean };
      frames: Array<{ looksBlank: boolean; contrast: number }>;
      warnings: string[];
      sheetPath: string | null;
    };
    expect(data.decodeOk).toBe(true);
    expect(data.width).toBe(320);
    expect(data.height).toBe(180);
    expect(data.audio.present).toBe(false);
    expect(data.frames[0]?.looksBlank).toBe(false);
    expect(data.frames[0]?.contrast).toBeGreaterThan(10);
    expect(data.warnings.some((w) => w.includes('No audio stream'))).toBe(true);
    expect(data.sheetPath).toBe('out/inspect-sheet.png');
    await expect(stat(join(dir, 'out', 'inspect-sheet.png'))).resolves.toMatchObject({ size: expect.any(Number) });
  });

  it('writes the film_inspect contact sheet to sheetPath and refuses an escaping sheetPath', async () => {
    await mkdir(join(dir, 'out'), { recursive: true });
    await makeClip(join(dir, 'out', 'sample.mp4'), 'video');

    const tools = craftTools({ storeFor: async () => store });
    const inspect = tools.find((tool) => tool.name === 'film_inspect')!;
    const result = await inspect.run({
      project: dir,
      file: 'out/sample.mp4',
      times: [0.5],
      sheetPath: 'out/sheets/custom-sheet.png',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const data = result.data as { sheetPath: string | null };
    expect(data.sheetPath).toBe('out/sheets/custom-sheet.png');
    await expect(stat(join(dir, 'out', 'sheets', 'custom-sheet.png'))).resolves.toMatchObject({ size: expect.any(Number) });
    await expect(stat(join(dir, 'out', 'inspect-sheet.png'))).rejects.toThrow();

    const escaped = await inspect.run({ project: dir, file: 'out/sample.mp4', sheetPath: '../escape.png' });
    expect(escaped.ok).toBe(false);
    if (escaped.ok) return;
    expect(escaped.code).toBe('INVALID_ARGS');
  });

  it('refuses film_inspect paths that escape the project directory', async () => {
    const tools = craftTools({ storeFor: async () => store });
    const inspect = tools.find((tool) => tool.name === 'film_inspect')!;
    const result = await inspect.run({ project: dir, file: '../outside.mp4' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('INVALID_ARGS');
  });
});
