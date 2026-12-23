import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ProjectSchema, type Project } from '@xuemint/schema';
import { compile } from '../src/filtergraph.js';
import { renderProject, resolveFfmpeg } from '../src/index.js';
import { makeProject, twoClipProject, videoAsset } from './fixtures.js';

function pair(transition: { kind: any; duration: number }) {
  return {
    ...twoClipProject,
    tracks: [
      {
        ...twoClipProject.tracks[0]!,
        clips: [
          twoClipProject.tracks[0]!.clips[0]!,
          { ...twoClipProject.tracks[0]!.clips[1]!, transition },
        ],
      },
    ],
  };
}

describe('A17 filtergraph compilation', () => {
  it('emits xfade segments for wipe, iris, zoom and pixelize transitions', () => {
    for (const kind of ['wipe-left', 'circle-open', 'zoom-in', 'pixelize'] as const) {
      const compiled = compile(pair({ kind, duration: 0.4 }), { projectDir: '/tmp', includeAudio: false });
      expect(compiled.filterComplex).toContain('xfade=transition=');
    }
  });

  it('supports sub-0.1s flash-black and strobe transitions', () => {
    const compiled = compile(pair({ kind: 'flash-black', duration: 0.05 }), { projectDir: '/tmp', includeAudio: false });
    expect(compiled.filterComplex).toContain('format=rgb24,fade=t=in:st=2:d=0.05:color=black,format=rgba');

    const flash = compile(pair({ kind: 'flash', duration: 0.15 }), { projectDir: '/tmp', includeAudio: false });
    expect(flash.filterComplex).toContain('fade=t=in:st=2:d=0.15:color=white');
    expect(flash.filterComplex).not.toContain('fade=t=in:st=2:d=0.15:alpha=1');

    const strobe = compile(pair({ kind: 'strobe', duration: 0.2 }), { projectDir: '/tmp', includeAudio: false });
    expect(strobe.filterComplex).toContain("hue=b='");
    expect(strobe.filterComplex).toContain('fade=t=in:st=2:d=0.2:color=white');

    const fade = compile(pair({ kind: 'fade', duration: 0.3 }), { projectDir: '/tmp', includeAudio: false });
    expect(fade.filterComplex).toContain('fade=t=in:st=2:d=0.3:alpha=1');
  });

  it('compiles stacked VFX primitives into the clip chain', () => {
    const project = makeProject({
      assets: [videoAsset],
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            {
              id: 'clp_1',
              assetId: 'ast_a',
              start: 0,
              duration: 2,
              effects: [
                { id: 'rgb-split', strength: 1.2 },
                { id: 'scanlines', strength: 0.8 },
              ],
            } as any,
          ],
        },
      ],
    });
    const compiled = compile(project, { projectDir: '/tmp', includeAudio: false });
    expect(compiled.filterComplex).toContain('rgbashift=');
    expect(compiled.filterComplex).toContain('drawgrid=');
  });

  it('pads overlay blend modes with neutral 0x808080 gray', () => {
    const project = makeProject({
      assets: [videoAsset],
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [{ id: 'clp_1', assetId: 'ast_a', start: 0, duration: 2 } as any],
        },
        {
          id: 'trk_v2',
          kind: 'video',
          clips: [{ id: 'clp_over', assetId: 'ast_a', start: 0.5, duration: 1, blend: 'overlay' } as any],
        },
      ],
    });
    const compiled = compile(project, { projectDir: '/tmp', includeAudio: false });
    expect(compiled.filterComplex).toContain('blend=all_mode=overlay');
    expect(compiled.filterComplex).toContain('color=0x808080');
  });
});

const execFileAsync = promisify(execFile);

describe('A17 flash transitions (real ffmpeg)', () => {
  const W = 64;
  const H = 36;
  let workDir = '';
  let ffmpegBin = '';

  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), 'xuemint-vfx-a17-'));
    ffmpegBin = (await resolveFfmpeg()).ffmpeg;
  }, 30_000);

  afterAll(async () => {
    if (workDir) await rm(workDir, { recursive: true, force: true });
  });

  async function renderPair(kind: 'flash' | 'flash-black' | 'strobe' | 'fade', duration: number): Promise<Buffer> {
    const dir = await mkdtemp(join(workDir, `run-${kind}-`));
    await mkdir(join(dir, 'assets'), { recursive: true });
    for (const [name, color] of [
      ['red.png', '0xC02020'],
      ['blue.png', '0x2040C0'],
    ] as const) {
      await execFileAsync(ffmpegBin, ['-y', '-f', 'lavfi', '-i', `color=c=${color}:s=${W}x${H}`, '-frames:v', '1', join(dir, 'assets', name)]);
    }
    const project: Project = ProjectSchema.parse({
      schemaVersion: 3,
      id: 'prj_flash_test',
      name: 'Flash Test',
      revision: 1,
      updatedAt: '2026-12-23T00:00:00.000Z',
      width: W,
      height: H,
      fps: 30,
      background: '#0F1F1B',
      assets: [
        { id: 'ast_red', kind: 'image', path: 'assets/red.png', duration: 0, width: W, height: H, hasAudio: false },
        { id: 'ast_blue', kind: 'image', path: 'assets/blue.png', duration: 0, width: W, height: H, hasAudio: false },
      ],
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          name: 'V1',
          muted: false,
          hidden: false,
          clips: [
            { id: 'clp_red', assetId: 'ast_red', start: 0, duration: 1, in: 0 },
            { id: 'clp_blue', assetId: 'ast_blue', start: 1, duration: 1, in: 0, transition: { kind, duration } },
          ],
        },
      ],
    });
    const out = join(dir, 'out.mp4');
    await renderProject(project, { projectDir: dir, outPath: out });
    const raw = join(dir, 'frames.rgb');
    await execFileAsync(ffmpegBin, ['-y', '-i', out, '-f', 'rawvideo', '-pix_fmt', 'rgb24', raw]);
    return readFile(raw);
  }

  function pixel(raw: Buffer, frame: number): [number, number, number] {
    const base = frame * W * H * 3 + ((H >> 1) * W + (W >> 1)) * 3;
    return [raw[base]!, raw[base + 1]!, raw[base + 2]!];
  }

  it('paints the first frame of a flash white and a flash-black black, then the incoming picture', async () => {
    const white = await renderPair('flash', 0.2);
    const first = pixel(white, 30);
    expect(first[0]).toBeGreaterThan(240);
    expect(first[1]).toBeGreaterThan(240);
    expect(first[2]).toBeGreaterThan(240);
    const whiteLater = pixel(white, 45);
    expect(whiteLater[2]).toBeGreaterThan(160);
    expect(whiteLater[0]).toBeLessThan(80);

    const black = await renderPair('flash-black', 0.1);
    const dark = pixel(black, 30);
    expect(dark[0]).toBeLessThan(12);
    expect(dark[1]).toBeLessThan(12);
    expect(dark[2]).toBeLessThan(12);
    const blackLater = pixel(black, 45);
    expect(blackLater[2]).toBeGreaterThan(160);
    expect(blackLater[0]).toBeLessThan(80);

    const strobe = await renderPair('strobe', 0.3);
    const lit = pixel(strobe, 30);
    expect(lit[0]).toBeGreaterThan(240);
    expect(lit[1]).toBeGreaterThan(240);
    expect(lit[2]).toBeGreaterThan(240);
  }, 60_000);

  it('keeps the legacy fade as a dip to the background', async () => {
    const faded = await renderPair('fade', 0.3);
    const start = pixel(faded, 30);
    /* Transparent incoming clip over the background #0F1F1B: neither white nor the blue picture. */
    expect(start[2]).toBeLessThan(120);
    expect(start[0]).toBeLessThan(120);
    const later = pixel(faded, 45);
    expect(later[2]).toBeGreaterThan(160);
    expect(later[0]).toBeLessThan(80);
  }, 60_000);
});
