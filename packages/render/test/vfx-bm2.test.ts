import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { compile, exportStill, resolveFfmpeg, type FfmpegPaths } from '../src/index.js';
import { makeProject, videoAsset } from './fixtures.js';

function run(bin: string, args: string[]): Promise<{ stdout: Buffer; stderr: Buffer }> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 32 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve({ stdout, stderr });
    });
  });
}

async function rgbaAt(file: string, x: number, y: number): Promise<[number, number, number, number]> {
  const { stdout } = await run('ffmpeg', [
    '-v', 'error', '-i', file, '-frames:v', '1', '-vf', `crop=1:1:${x}:${y},format=rgba`, '-f', 'rawvideo', 'pipe:1',
  ]);
  expect(stdout.length).toBeGreaterThanOrEqual(4);
  return [stdout[0]!, stdout[1]!, stdout[2]!, stdout[3]!];
}

function oneClip(effects: Array<{ id: string; strength: number }>): Project {
  return makeProject({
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
            in: 0,
            speed: 1,
            volume: 1,
            text: null,
            effects,
          } as never,
        ],
      },
    ],
  });
}

function imageProject(assetId: string, effects: Array<{ id: string; strength: number }>): Project {
  return parseProject({
    schemaVersion: 1,
    id: 'prj_bm2test1',
    name: 'BM2',
    width: 320,
    height: 180,
    fps: 10,
    background: '#0F1F1B',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      { id: assetId, kind: 'image', path: `assets/${assetId}.png`, duration: null, width: 320, height: 180, hasAudio: false },
    ],
    compositions: [],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [
          {
            id: 'clp_img',
            assetId,
            start: 0,
            duration: 2,
            in: 0,
            x: 0.5,
            y: 0.5,
            scale: 1,
            rotation: 0,
            opacity: 1,
            blend: 'normal',
            fadeIn: 0,
            fadeOut: 0,
            motion: 'none',
            effects,
            look: 'none',
            lookStrength: 1,
            brightness: 0,
            contrast: 0,
            saturation: 0,
            temperature: 0,
            invert: 0,
            crop: { left: 0, top: 0, right: 0, bottom: 0 },
            bars: { top: 0, bottom: 0, left: 0, right: 0, color: '#000000' },
            masks: [],
            mask: [],
            flipH: false,
            flipV: false,
            keyframes: {},
          },
        ],
      },
    ],
  });
}

describe('BM2 effect breadth: layer styles, time, keying, simulation', () => {
  let dir = '';
  let ffmpeg: FfmpegPaths;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'xuemint-bm2-test-'));
    await mkdir(join(dir, 'assets'), { recursive: true });
    ffmpeg = await resolveFfmpeg();
    await run(ffmpeg.ffmpeg, [
      '-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black@0:s=320x180,format=rgba',
      '-vf', 'drawbox=x=110:y=40:w=100:h=100:color=red@1:t=fill:replace=1', '-frames:v', '1', join(dir, 'assets', 'ast_sq.png'),
    ]);
    await run(ffmpeg.ffmpeg, [
      '-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x00b140:s=320x180,format=rgba',
      '-vf', 'drawbox=x=110:y=40:w=100:h=100:color=red@1:t=fill:replace=1', '-frames:v', '1', join(dir, 'assets', 'ast_green.png'),
    ]);
  });

  afterAll(async () => {
    if (dir !== '') await rm(dir, { recursive: true, force: true });
  });

  it('compiles every new VFX id into a filtergraph', () => {
    const expected: Record<string, string> = {
      'layer-drop-shadow': 'pad=iw+',
      'layer-inner-glow': 'alphamerge',
      'layer-outer-glow': 'colorchannelmixer=rr=0.35',
      'layer-bevel': 'convolution=',
      'layer-satin': 'all_mode=softlight',
      'layer-stroke': 'edgedetect=',
      echo: 'tmix=frames=',
      'posterize-time': 'fps=',
      'time-displacement': "weights='1.000 0.700",
      keylight: 'chromakey=color=0x00b140',
      rainfall: 'noise=alls=',
      caustics: 'all_mode=hardlight',
      'wave-world': 'displace=edge=mirror',
      shatter: 'shufflepixels=width=',
    };
    for (const [id, token] of Object.entries(expected)) {
      const compiled = compile(oneClip([{ id, strength: 1 }]), { projectDir: '/tmp', includeAudio: false });
      expect(compiled.filterComplex, id).toContain(token);
    }
  });

  it('compiles the new blend modes into the blend layer branch', () => {
    for (const blend of ['pinlight', 'subtract', 'divide', 'grainmerge', 'grainextract'] as const) {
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
                in: 0,
                speed: 1,
                volume: 1,
                text: null,
                blend,
              } as never,
            ],
          },
        ],
      });
      const compiled = compile(project, { projectDir: '/tmp', includeAudio: false });
      expect(compiled.filterComplex, blend).toContain(`all_mode=${blend}`);
    }
  });

  it('renders a drop shadow behind a transparent square', async () => {
    const project = imageProject('ast_sq', [{ id: 'layer-drop-shadow', strength: 1 }]);
    const out = join(dir, 'shadow.png');
    await exportStill(project, { projectDir: dir, at: 0.1, outPath: out, ffmpegPath: ffmpeg.ffmpeg });
    const bg = await rgbaAt(out, 10, 10);
    const shadow = await rgbaAt(out, 213, 143);
    const inside = await rgbaAt(out, 160, 90);
    expect(inside[0]).toBeGreaterThan(200);
    expect(inside[1]).toBeLessThan(40);
    const bgLum = bg[0] + bg[1] + bg[2];
    const shadowLum = shadow[0] + shadow[1] + shadow[2];
    expect(shadowLum).toBeLessThan(bgLum);
  });

  it('keys a green screen to transparent with keylight', async () => {
    const project = imageProject('ast_green', [{ id: 'keylight', strength: 1 }]);
    const out = join(dir, 'keyed.png');
    await exportStill(project, { projectDir: dir, at: 0.1, outPath: out, ffmpegPath: ffmpeg.ffmpeg });
    const corner = await rgbaAt(out, 10, 10);
    const center = await rgbaAt(out, 160, 90);
    expect(corner[1]).toBeLessThan(80);
    expect(center[0]).toBeGreaterThan(200);
    expect(center[1]).toBeLessThan(40);
  });
});
