import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ProjectSchema, evaluateMotion, motionEdgePad, motionTravel, type Motion, type MotionEdge, type Project } from '@xuemint/schema';
import { compile, renderProject, resolveFfmpeg } from '../src/index.js';

const execFileAsync = promisify(execFile);

let workDir = '';
let ffmpegBin = '';
let card = Buffer.alloc(0);

/** Pixel at (x, y) of the frame at `at` seconds, as raw RGB triplets. */
async function frameRgb(video: string, at: number, width: number, height: number): Promise<Buffer> {
  const { stdout } = await execFileAsync(
    ffmpegBin,
    ['-v', 'error', '-ss', String(at), '-i', video, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'],
    { encoding: 'buffer', maxBuffer: 32 << 20 },
  );
  const buf = stdout as Buffer;
  expect(buf.length).toBe(width * height * 3);
  return buf;
}

/** Brightness of the four 2×2 corner patches, summed over red/green/blue. */
function corners(buf: Buffer, width: number, height: number): number[] {
  const luma = (x: number, y: number): number => {
    const i = (y * width + x) * 3;
    return buf[i]! + buf[i + 1]! + buf[i + 2]!;
  };
  return [
    luma(1, 1),
    luma(width - 2, 1),
    luma(1, height - 2),
    luma(width - 2, height - 2),
  ];
}

function makeProject(motion: Motion, strength: number, edge: MotionEdge, width = 160, height = 90): Project {
  return ProjectSchema.parse({
    schemaVersion: 4,
    id: 'prj_edge_fill',
    name: 'Edge Fill',
    revision: 1,
    updatedAt: '2026-12-23T00:00:00.000Z',
    width,
    height,
    fps: 15,
    background: '#000000',
    assets: [
      { id: 'ast_card', kind: 'image', path: 'assets/card.png', duration: 0, width, height, hasAudio: false },
    ],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        name: 'V1',
        muted: false,
        hidden: false,
        clips: [
          {
            id: 'clp_card',
            assetId: 'ast_card',
            start: 0,
            duration: 1,
            in: 0,
            scale: 1,
            x: 0.5,
            y: 0.5,
            motion,
            motionStrength: strength,
            motionEdge: edge,
          },
        ],
      },
    ],
  });
}

describe('A49 motion edge fill (schema maths)', () => {
  it('bounds every motion with a dense sweep', () => {
    /* The plate is sized from these analytic bounds, so they must hold on every frame and not
       just the frames a test happens to sample. */
    const motions = [
      'shake',
      'pan-right',
      'pan-down',
      'whip-left',
      'whip-up',
      'handheld',
      'handheld-heavy',
      'camera-bump',
      'bass-hit',
      'impact-slam',
      'earthquake',
      'jitter',
      'shiver',
      'glitch-shake',
      'sway',
      'drift-diag-br',
      'orbit-left',
      'punch-in',
      'crash-zoom',
      'zoom-bounce',
      'wobble',
    ] as const;
    for (const motion of motions) {
      for (const strength of [0.4, 1, 1.7]) {
        const travel = motionTravel(motion, strength);
        let maxDx = 0;
        let maxDy = 0;
        let minZoom = 1;
        for (let step = 0; step <= 2000; step += 1) {
          const time = step * 0.013;
          const pose = evaluateMotion(motion, strength, Math.min(1, step / 2000), time);
          maxDx = Math.max(maxDx, Math.abs(pose.dx));
          maxDy = Math.max(maxDy, Math.abs(pose.dy));
          minZoom = Math.min(minZoom, pose.zoom);
        }
        expect(maxDx, `${motion} dx @${strength}`).toBeLessThanOrEqual(travel.dx + 1e-9);
        expect(maxDy, `${motion} dy @${strength}`).toBeLessThanOrEqual(travel.dy + 1e-9);
        expect(minZoom, `${motion} zoom @${strength}`).toBeGreaterThanOrEqual(travel.minZoom - 1e-9);
      }
    }
  });

  it('asks for no fill when the picture cannot uncover the frame', () => {
    expect(motionEdgePad('none', 1)).toEqual({ x: 0, y: 0 });
    expect(motionEdgePad('zoom-in', 2)).toEqual({ x: 0, y: 0 });
    expect(motionEdgePad('pan-right', 2, 0.5)).toEqual({ x: 0, y: 0 });
    /* A full-canvas pan of 0.06 canvas fractions per unit strength needs that much fill. */
    expect(motionEdgePad('pan-right', 1).x).toBeCloseTo(0.06, 6);
    expect(motionEdgePad('pan-right', 1).y).toBeCloseTo(0, 6);
    /* A zoom-out that reaches 0.94 needs (0.5/0.94 - 0.5) on every side. */
    expect(motionEdgePad('crash-zoom', 1).x).toBeCloseTo(0.5 / 0.94 - 0.5, 6);
  });

  it('compiles the plate before the per-frame zoom and picks the fill style', () => {
    const compiled = compile(makeProject('pan-right', 2, 'mirror'), { projectDir: workDir, includeAudio: false });
    const graph = compiled.filterComplex;
    expect(graph).toContain('hstack=inputs=3');
    expect(graph).toContain('hflip');
    expect(graph).toMatch(/\[ovr0\]format=rgba\[pl0a\];\[pl0a\]split=3/);
    /* A pure pan has no per-frame zoom, so the plate feeds the overlay directly. */
    expect(graph).toContain('[ehpl0]null[ov0]');

    const tile = compile(makeProject('pan-right', 2, 'tile'), { projectDir: workDir, includeAudio: false });
    expect(tile.filterComplex).toContain('crop=20:ih:iw-20:0');
    expect(tile.filterComplex).not.toContain('hflip');

    const stretch = compile(makeProject('pan-right', 2, 'stretch'), { projectDir: workDir, includeAudio: false });
    expect(stretch.filterComplex).toContain('crop=1:ih:0:0,scale=20:ih');

    /* A zoom-out shrinks the plate, so the per-frame zoom runs after the plate is built. */
    const zoomed = compile(makeProject('wobble', 2, 'mirror'), { projectDir: workDir, includeAudio: false });
    const zoomGraph = zoomed.filterComplex;
    expect(zoomGraph).toContain('vstack=inputs=3');
    expect(zoomGraph.indexOf('hstack=inputs=3')).toBeLessThan(zoomGraph.indexOf('scale=eval=frame'));
    expect(zoomGraph).toMatch(/\[pl0z\]null\[ov0\]/);

    /* A zoom-in never uncovers the edge, so no plate is built for it. */
    const zoomIn = compile(makeProject('zoom-in', 2, 'mirror'), { projectDir: workDir, includeAudio: false });
    expect(zoomIn.filterComplex).not.toContain('hstack=inputs=3');
    expect(zoomIn.filterComplex).not.toContain('vflip');
    const plain = compile(makeProject('pan-right', 2, 'none'), { projectDir: workDir, includeAudio: false });
    expect(plain.filterComplex).not.toContain('hstack=inputs=3');
    expect(plain.filterComplex).not.toContain('vflip');
  });
});

describe('A49 motion edge fill (real ffmpeg)', () => {
  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), 'xuemint-edge-fill-'));
    const paths = await resolveFfmpeg();
    ffmpegBin = paths.ffmpeg;
    /* A bright card: black corners under it mean the background is showing through. */
    await execFileAsync(ffmpegBin, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=yellow:s=160x90',
      '-frames:v',
      '1',
      join(workDir, 'card.png'),
    ]);
    card = await readFile(join(workDir, 'card.png'));
  }, 30_000);

  afterAll(async () => {
    if (workDir) await rm(workDir, { recursive: true, force: true });
  });

  async function render(motion: Motion, strength: number, edge: MotionEdge): Promise<string> {
    const dir = join(workDir, `run-${motion}-${edge}-${Math.random().toString(36).slice(2)}`);
    await mkdir(join(dir, 'assets'), { recursive: true });
    await writeFile(join(dir, 'assets', 'card.png'), card);
    const out = join(dir, 'out.mp4');
    await renderProject(makeProject(motion, strength, edge), { projectDir: dir, outPath: out });
    return out;
  }

  it('leaves black corners without a fill (the bug the mode fixes)', async () => {
    const panned = await render('pan-right', 2, 'none');
    const far = corners(await frameRgb(panned, 0.9, 160, 90), 160, 90);
    expect(Math.min(...far)).toBeLessThan(60);
  }, 60_000);

  it('fills the corners through a pan, a shake and a zoom-out', async () => {
    const cases: Array<[Motion, number, number]> = [
      ['pan-right', 2, 0.9],
      ['earthquake', 1.6, 0.4],
      ['handheld-heavy', 2, 0.25],
      ['wobble', 2, 0.2],
      ['punch-out', 2, 0.02],
    ];
    for (const edge of ['mirror', 'tile', 'stretch'] as const) {
      for (const [motion, strength, at] of cases) {
        let video: string;
        try {
          video = await render(motion, strength, edge);
        } catch (error) {
          const details = (error as { details?: { stderr?: string } }).details;
          throw new Error(`${edge} ${motion}: ${details?.stderr ?? String(error)}`);
        }
        const frame = await frameRgb(video, at, 160, 90);
        const min = Math.min(...corners(frame, 160, 90));
        expect(min, `${edge} ${motion} @${at}s corner`).toBeGreaterThan(120);
      }
    }
  }, 180_000);
});
