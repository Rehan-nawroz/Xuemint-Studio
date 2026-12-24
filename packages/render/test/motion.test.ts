import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ProjectSchema, type Motion, type Project } from '@xuemint/schema';
import { renderProject, resolveFfmpeg } from '../src/index.js';

const execFileAsync = promisify(execFile);

let workDir = '';
let ffmpegBin = '';

/** Extract raw RGB24 bytes at timestamp `at` seconds. */
async function frameRgb(video: string, at: number, width: number, height: number): Promise<Buffer> {
  const out = join(workDir, `frame-${Math.random().toString(36).slice(2)}.rgb`);
  await execFileAsync(ffmpegBin, [
    '-y',
    '-ss',
    String(at),
    '-i',
    video,
    '-frames:v',
    '1',
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgb24',
    out,
  ]);
  const buf = await readFile(out);
  expect(buf.length).toBe(width * height * 3);
  return buf;
}

/** Centroid (average x, y) and count of bright pixels (r+g+b > 450). */
function brightStats(buf: Buffer, width: number, height: number): { count: number; cx: number; cy: number } {
  let count = 0;
  let sx = 0;
  let sy = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 3;
      if (buf[i]! + buf[i + 1]! + buf[i + 2]! > 450) {
        count += 1;
        sx += x;
        sy += y;
      }
    }
  }
  return { count, cx: count ? sx / count : 0, cy: count ? sy / count : 0 };
}

/** Number of bright pixels strictly above the horizontal midline of the sprite. */
function cornerDiffCount(a: Buffer, b: Buffer): number {
  let changed = 0;
  for (let i = 0; i < a.length; i += 3) {
    const d = Math.abs(a[i]! - b[i]!) + Math.abs(a[i + 1]! - b[i + 1]!) + Math.abs(a[i + 2]! - b[i + 2]!);
    if (d > 80) changed += 1;
  }
  return changed;
}

function makeProject(motion: Motion, motionStrength: number, width = 320, height = 180): Project {
  return ProjectSchema.parse({
    schemaVersion: 3,
    id: 'prj_motion_test',
    name: 'Motion Test',
    revision: 1,
    updatedAt: '2026-12-23T00:00:00.000Z',
    width,
    height,
    fps: 15,
    background: '#000000',
    assets: [
      {
        id: 'ast_box',
        kind: 'image',
        path: 'assets/box.png',
        duration: 0,
        width,
        height,
        hasAudio: false,
      },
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
            id: 'clp_box',
            assetId: 'ast_box',
            start: 0,
            duration: 2,
            in: 0,
            scale: 0.45,
            x: 0.5,
            y: 0.5,
            motion,
            motionStrength,
          },
        ],
      },
    ],
  });
}

describe('motion renderer (A16, real ffmpeg)', () => {
  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), 'xuemint-motion-test-'));
    const paths = await resolveFfmpeg();
    ffmpegBin = paths.ffmpeg;
    // White rectangle on black background so centroid / area / rotation are trivial to measure.
    await execFileAsync(ffmpegBin, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=white:s=320x180',
      '-frames:v',
      '1',
      join(workDir, 'box.png'),
    ]);
  }, 30_000);

  afterAll(async () => {
    if (workDir) await rm(workDir, { recursive: true, force: true });
  });

  async function renderMotion(motion: Motion, motionStrength = 1): Promise<string> {
    const dir = await mkdtemp(join(workDir, `run-${motion}-`));
    const assetsDir = join(dir, 'assets');
    await mkdir(assetsDir, { recursive: true });
    const box = await readFile(join(workDir, 'box.png'));
    await writeFile(join(assetsDir, 'box.png'), box);
    const out = join(dir, 'out.mp4');
    const project = makeProject(motion, motionStrength);
    await renderProject(project, { projectDir: dir, outPath: out });
    return out;
  }

  it('pans right by real canvas pixels (main_w multiplier fix)', async () => {
    const video = await renderMotion('pan-right', 1.5);
    const start = brightStats(await frameRgb(video, 0.0, 320, 180), 320, 180);
    const end = brightStats(await frameRgb(video, 1.9, 320, 180), 320, 180);
    // Expected shift ≈ 0.06 * 1.5 * 320 = 28.8 px (not 0.09 px!).
    expect(end.cx - start.cx).toBeGreaterThan(20);
    expect(Math.abs(end.cy - start.cy)).toBeLessThan(2);
  }, 30_000);

  it('zooms rapidly with snap-zoom-in', async () => {
    const video = await renderMotion('snap-zoom-in', 1.5);
    const start = brightStats(await frameRgb(video, 0.0, 320, 180), 320, 180);
    const mid = brightStats(await frameRgb(video, 0.6, 320, 180), 320, 180);
    // Area grows roughly (1 + 0.16*1.5)^2 ≈ 1.54x.
    expect(mid.count).toBeGreaterThan(start.count * 1.35);
  }, 30_000);

  it('rotates the clip dynamically with dutch-right and swirl-in', async () => {
    const dutch = await renderMotion('dutch-right', 1.8);
    const f0 = await frameRgb(dutch, 0.0, 320, 180);
    const f1 = await frameRgb(dutch, 1.9, 320, 180);
    expect(cornerDiffCount(f0, f1)).toBeGreaterThan(1000);

    const swirl = await renderMotion('swirl-in', 1.5);
    const s0 = brightStats(await frameRgb(swirl, 0.0, 320, 180), 320, 180);
    const s1 = brightStats(await frameRgb(swirl, 1.9, 320, 180), 320, 180);
    expect(s1.count).toBeGreaterThan(s0.count * 1.25);
  }, 30_000);

  it('keeps every corner covered for un-scaled rotation motions on tall and wide canvases', async () => {
    async function renderCard(motion: Motion, motionStrength: number, width: number, height: number): Promise<string> {
      const dir = await mkdtemp(join(workDir, `run-cover-${motion}-`));
      const assetsDir = join(dir, 'assets');
      await mkdir(assetsDir, { recursive: true });
      await execFileAsync(ffmpegBin, [
        '-y',
        '-f',
        'lavfi',
        '-i',
        `color=c=white:s=${width}x${height},format=rgba`,
        '-frames:v',
        '1',
        join(assetsDir, 'card.png'),
      ]);
      const out = join(dir, 'out.mp4');
      const project = ProjectSchema.parse({
        schemaVersion: 3,
        id: 'prj_motion_cover_test',
        name: 'Motion Cover Test',
        revision: 1,
        updatedAt: '2026-12-23T00:00:00.000Z',
        width,
        height,
        fps: 15,
        background: '#000000',
        assets: [
          {
            id: 'ast_card',
            kind: 'image',
            path: 'assets/card.png',
            duration: 0,
            width,
            height,
            hasAudio: false,
          },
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
                duration: 0.8,
                in: 0,
                scale: 1,
                x: 0.5,
                y: 0.5,
                motion,
                motionStrength,
              },
            ],
          },
        ],
      });
      await renderProject(project, { projectDir: dir, outPath: out });
      return out;
    }

    const cases: Array<[Motion, number, number, number]> = [
      ['swirl-in', 1.5, 360, 400],
      ['earthquake', 1.5, 360, 400],
      ['dutch-right', 2, 640, 360],
      ['roll-cw', 2, 640, 360],
    ];
    for (const [motion, strength, width, height] of cases) {
      const video = await renderCard(motion, strength, width, height);
      for (const at of [0.2, 0.5, 0.7]) {
        const frame = await frameRgb(video, at, width, height);
        for (const [x, y] of [
          [2, 2],
          [width - 3, 2],
          [2, height - 3],
          [width - 3, height - 3],
        ] as const) {
          const i = (y * width + x) * 3;
          const luma = frame[i]! + frame[i + 1]! + frame[i + 2]!;
          expect(luma, `${motion} s=${strength} ${width}x${height} @${at}s corner ${x},${y}`).toBeGreaterThan(540);
        }
      }
    }
  }, 60_000);

  it('keeps the per-frame zoom working through a mono look (no transparent corners)', async () => {
    /* `hue=s=0` makes ffmpeg auto-insert a converter with the first frame's size; the dynamic
       zoom must run after the grade chain or later frames shrink back and uncover the rotation. */
    const dir = await mkdtemp(join(workDir, 'run-mono-swirl-'));
    const assetsDir = join(dir, 'assets');
    await mkdir(assetsDir, { recursive: true });
    await execFileAsync(ffmpegBin, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=white:s=360x400',
      '-frames:v',
      '1',
      join(assetsDir, 'card.png'),
    ]);
    const out = join(dir, 'out.mp4');
    const project = ProjectSchema.parse({
      schemaVersion: 3,
      id: 'prj_motion_mono_test',
      name: 'Motion Mono Test',
      revision: 1,
      updatedAt: '2026-12-23T00:00:00.000Z',
      width: 360,
      height: 400,
      fps: 15,
      background: '#000000',
      assets: [
        {
          id: 'ast_card',
          kind: 'image',
          path: 'assets/card.png',
          duration: 0,
          width: 360,
          height: 400,
          hasAudio: false,
        },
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
              duration: 0.8,
              in: 0,
              scale: 1.06,
              x: 0.5,
              y: 0.5,
              saturation: -1,
              /* An advanced grade emits `format=rgba,lut3d` after `hue`; with the zoom before that
                 conversion ffmpeg's auto-scaler froze the frame at its first-frame size. */
              grade: { exposure: 0.1 },
              motion: 'swirl-in',
              motionStrength: 1.1,
            },
          ],
        },
      ],
    });
    await renderProject(project, { projectDir: dir, outPath: out });
    const frame = await frameRgb(out, 0.7, 360, 400);
    const luma = (x: number, y: number): number => {
      const i = (y * 360 + x) * 3;
      return frame[i]! + frame[i + 1]! + frame[i + 2]!;
    };
    /* Every corner is inside the zoomed, rotated white card — not a transparent wedge over black. */
    for (const [x, y] of [[2, 2], [357, 2], [2, 397], [357, 397], [180, 200]]) {
      expect(luma(x!, y!)).toBeGreaterThan(540);
    }
  }, 30_000);
});
