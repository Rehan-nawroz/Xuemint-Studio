import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  compareLook,
  measureLook,
  probeVideo,
  renderReverseMarkdown,
  renderStyleMarkdown,
  resolveFfmpeg,
  reversePlan,
  sameLook,
  samplePalette,
  styleSample,
} from '../src/index.js';

const execFileAsync = promisify(execFile);

describe('BM10 reverse plan and style sampler', () => {
  let dir = '';
  let refPath = '';
  let monoPath = '';
  let warmPath = '';
  let audioPath = '';

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'xuemint-measure-'));
    const { ffmpeg } = await resolveFfmpeg();
    refPath = join(dir, 'ref.mp4');
    monoPath = join(dir, 'mono.mp4');
    warmPath = join(dir, 'warm.mp4');
    audioPath = join(dir, 'audio.mp4');

    const mk = async (out: string, args: string[]) => {
      await execFileAsync(ffmpeg, ['-y', '-v', 'error', ...args, '-pix_fmt', 'yuv420p', '-c:v', 'mpeg4', '-q:v', '4', out]);
    };
    await mk(refPath, [
      '-f',
      'lavfi',
      '-i',
      'smptebars=s=160x120:r=20:d=1[a];testsrc2=s=160x120:r=20:d=1[b];[a][b]concat=n=2:v=1:a=0',
    ]);
    await mk(monoPath, ['-f', 'lavfi', '-i', 'color=c=0x808080:s=160x120:r=20:d=2']);
    await mk(warmPath, ['-f', 'lavfi', '-i', 'color=c=0xCC5522:s=160x120:r=20:d=2']);
    await mk(audioPath, [
      '-f',
      'lavfi',
      '-i',
      'color=c=0x336699:s=160x120:r=20:d=2',
      '-f',
      'lavfi',
      '-i',
      'aevalsrc=0.8*sin(2*PI*1000*t)*lt(mod(t\\,0.5)\\,0.03):d=2:s=16000',
      '-shortest',
      '-c:a',
      'aac',
    ]);
  }, 60_000);

  afterAll(async () => {
    if (dir !== '') await rm(dir, { recursive: true, force: true });
  });

  it('probes canvas, rate, frames, codec and audio presence', async () => {
    const probe = await probeVideo(refPath);
    expect(probe.width).toBe(160);
    expect(probe.height).toBe(120);
    expect(probe.fps).toBe(20);
    expect(probe.duration).toBeGreaterThan(1.8);
    expect(probe.duration).toBeLessThan(2.2);
    expect(probe.frames).toBeGreaterThanOrEqual(38);
    expect(probe.audio).toBe(false);
    expect(probe.codec).toBe('mpeg4');
    expect(probe.vfr).toBe(false);
    expect(probe.hdr).toBe(false);
    expect(probe.notes.join(' ')).toContain('no sound');

    const withAudio = await probeVideo(audioPath);
    expect(withAudio.audio).toBe(true);
    expect(withAudio.notes.join(' ')).not.toContain('no sound');
  }, 30_000);

  it('measures look statistics and compares them', async () => {
    const mono = await measureLook(monoPath, { fps: 2 });
    expect(mono.frames).toBeGreaterThan(0);
    expect(mono.saturation).toBeLessThan(0.05);
    expect(mono.bwShare).toBe(1);
    expect(Math.abs(mono.warmth)).toBeLessThan(5);

    const warm = await measureLook(warmPath, { fps: 2 });
    expect(warm.warmth).toBeGreaterThan(60);
    expect(warm.saturation).toBeGreaterThan(0.5);
    expect(warm.bwShare).toBe(0);

    const same = compareLook(warm, warm);
    expect(same.lumaRatio).toBe(1);
    expect(same.warmthDiff).toBe(0);
    expect(sameLook(same)).toBe(true);
    const different = compareLook(mono, warm);
    expect(sameLook(different)).toBe(false);
  }, 30_000);

  it('samples the dominant palette colours', async () => {
    const palette = await samplePalette(warmPath, { colors: 3 });
    expect(palette.length).toBeGreaterThan(0);
    const hex = palette[0]!.hex;
    expect(hex).toMatch(/^#[0-9A-F]{6}$/);
    const channels = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16));
    expect(Math.abs(channels[0]! - 0xcc)).toBeLessThanOrEqual(4);
    expect(Math.abs(channels[1]! - 0x55)).toBeLessThanOrEqual(4);
    expect(Math.abs(channels[2]! - 0x22)).toBeLessThanOrEqual(4);
    expect(palette[0]!.share).toBeGreaterThan(0.95);
  }, 30_000);

  it('builds a reverse plan with cuts, shots, look and palette', async () => {
    const plan = await reversePlan(refPath, { fps: 20, threshold: 20 });
    expect(plan.probe.width).toBe(160);
    expect(plan.cuts.length).toBe(1);
    expect(Math.abs(plan.cuts[0]!.t - 1)).toBeLessThanOrEqual(0.1);
    expect(plan.shots).toHaveLength(2);
    expect(plan.shots[0]!.start).toBe(0);
    expect(plan.shots[1]!.end).toBeCloseTo(plan.probe.duration, 2);
    expect(plan.look.frames).toBeGreaterThan(0);
    expect(plan.palette.length).toBeGreaterThan(0);
    expect(plan.audio).toBeNull();
    expect(plan.newProject).toMatchObject({ width: 160, height: 120, fps: 20 });
    const markdown = renderReverseMarkdown(plan);
    expect(markdown).toContain('# Reverse plan');
    expect(markdown).toContain('| 1 | 0s |');
    expect(markdown).toContain('xuemint new <dir> --size 160x120 --fps 20');
  }, 30_000);

  it('samples pacing, look, palette and suggestions into a style sheet', async () => {
    const sheet = await styleSample(refPath, { fps: 20, threshold: 20 });
    expect(sheet.pacing.shots).toBe(2);
    expect(sheet.pacing.averageShot).toBeGreaterThan(0.8);
    expect(sheet.pacing.averageShot).toBeLessThan(1.2);
    expect(sheet.pacing.cutsPerMinute).toBeGreaterThan(20);
    expect(sheet.pacing.cuts).toHaveLength(1);
    expect(sheet.suggestions.registry.length).toBeGreaterThan(0);
    expect(sheet.markdown).toContain('# Style sheet');
    expect(sheet.markdown).toContain('## Pacing');
    expect(renderStyleMarkdown({ ...sheet, markdown: '' })).toContain('Suggested registry entries');

    const mono = await styleSample(monoPath, { fps: 10 });
    expect(mono.suggestions.registry).toContain('filter-noir');
    const warm = await styleSample(warmPath, { fps: 10 });
    expect(warm.suggestions.registry).toContain('filter-golden');
  }, 60_000);

  it('reports audio tempo and beat alignment when the reference has sound', async () => {
    const sheet = await styleSample(audioPath, { fps: 20 });
    expect(sheet.audio).not.toBeNull();
    expect(sheet.audio!.present).toBe(true);
    expect(sheet.audio!.beatsOnCuts).toBeGreaterThanOrEqual(0);
    expect(sheet.markdown).toContain('## Sound');
  }, 30_000);
});
