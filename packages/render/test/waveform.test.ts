import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { compile, prepareWaveforms, waveformPng } from '../src/index.js';

let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'xuemint waveforms '));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function project(energyValues: number[] = [0, 1, 0, 1, 0, 1], waveform: Record<string, unknown> = {}): Project {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_waveform1',
    name: 'Waveform',
    width: 96,
    height: 54,
    fps: 10,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [{ id: 'ast_a', kind: 'audio', path: 'assets/a.wav', duration: 6, width: null, height: null, hasAudio: true }],
    audio: [{ assetId: 'ast_a', energy: { start: 0, hop: 1, values: energyValues } }],
    tracks: [
      { id: 'trk_a', kind: 'audio', clips: [{ id: 'clp_audio', assetId: 'ast_a', start: 0, duration: 6 }] },
      {
        id: 'trk_v',
        kind: 'video',
        clips: [
          {
            id: 'clp_w',
            assetId: null,
            start: 0,
            duration: 6,
            waveform: { sourceClipId: 'clp_audio', bars: 10, gap: 0.2, height: 0.6, minHeight: 0.1, variation: 0, pulse: 0, ...waveform },
          },
        ],
      },
    ],
  });
}

describe('prepareWaveforms (BP8)', () => {
  it('rasterises a waveform clip to an animated PNG sequence and cleans up', async () => {
    const prepared = await prepareWaveforms(project(), { projectDir: dir, fps: 10 });
    const file = prepared.files.clp_w!;
    expect(file.animated).toBe(true);
    expect(file.width).toBe(96);
    expect(file.height).toBe(54);
    expect(file.file.endsWith('frame-%06d.png')).toBe(true);
    expect(file.firstFrame).toBe(0);
    const silent = await readFile(file.file.replace('%06d', '000001'));
    const loud = await readFile(file.file.replace('%06d', '000011'));
    expect(silent.length).toBeGreaterThan(100);
    expect(loud.length).toBeGreaterThan(100);
    expect(silent.equals(loud)).toBe(false);
    expect((await stat(file.file.replace('%06d', '000060'))).size).toBeGreaterThan(100);
    await prepared.cleanup();
    await expect(stat(file.file.replace('%06d', '000001'))).rejects.toThrow();
  });

  it('reuses a matching cache and rebuilds when the stored energy changes', async () => {
    const first = await prepareWaveforms(project(), { projectDir: dir, fps: 10 });
    const file = first.files.clp_w!.file;
    const before = await readFile(file.replace('%06d', '000011'));
    const cached = await prepareWaveforms(project(), { projectDir: dir, fps: 10 });
    expect(cached.files.clp_w!.file).toBe(file);
    await cached.cleanup();
    expect((await stat(file.replace('%06d', '000011'))).size).toBeGreaterThan(100);
    const changed = await prepareWaveforms(project([0, 0, 0, 0, 0, 0]), { projectDir: dir, fps: 10 });
    const after = await readFile(file.replace('%06d', '000011'));
    expect(after.equals(before)).toBe(false);
    await changed.cleanup();
    await expect(stat(file.replace('%06d', '000011'))).rejects.toThrow();
  });

  it('prepares only the requested window frames for a still render', async () => {
    const prepared = await prepareWaveforms(project(), { projectDir: dir, fps: 10, window: { start: 0.5, duration: 0.2 } });
    const file = prepared.files.clp_w!;
    expect(file.firstFrame).toBe(5);
    const frame1 = file.file.replace('%06d', '000001');
    expect((await stat(frame1)).size).toBeGreaterThan(100);
    expect((await stat(file.file.replace('%06d', '000002'))).size).toBeGreaterThan(100);
    await expect(stat(file.file.replace('%06d', '000003'))).rejects.toThrow();
    await prepared.cleanup();
  });

  it('registers waveform:<clipId> as a frame-sequence input in the graph', async () => {
    const prepared = await prepareWaveforms(project(), { projectDir: dir, fps: 10, window: { start: 0.5, duration: 0.2 } });
    const graph = compile(project(), { projectDir: dir, waveformFiles: prepared.files });
    const inputs = graph.inputs.join(' ');
    expect(inputs).toContain('-framerate 10');
    expect(inputs).toContain('-start_number 1');
    expect(inputs).toContain(prepared.files.clp_w!.file.replaceAll(String.fromCharCode(92), '/'));
    expect(graph.filterComplex).toContain('overlay');
    await prepared.cleanup();
  });

  it('rasterises one frame to a PNG buffer', () => {
    const base = project();
    const png = waveformPng(base, base.tracks[1]!.clips[0]!.waveform!, 1, 96, 54);
    expect(png.length).toBeGreaterThan(100);
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  });
});
