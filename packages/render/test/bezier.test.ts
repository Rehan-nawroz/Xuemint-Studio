import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { evaluateKeyframes, parseProject, type Keyframe, type Project } from '@xuemint/schema';
import { renderProject, resolveFfmpeg } from '../src/index.js';

const execFileAsync = promisify(execFile);

let workDir = '';
let ffmpegBin = '';

/* Solid white 160 x 90 image used as the only picture on every render. */
function whitePpm(): Buffer {
  const width = 160;
  const height = 90;
  const header = Buffer.from(`P6\n${width} ${height}\n255\n`, 'ascii');
  const pixels = Buffer.alloc(width * height * 3, 255);
  return Buffer.concat([header, pixels]);
}

function makeProject(overrides: Record<string, unknown>): Project {
  return parseProject({
    schemaVersion: 3,
    id: 'prj_bezier01',
    name: 'Bezier curves',
    width: 160,
    height: 90,
    fps: 10,
    background: '#000000',
    revision: 1,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [{ id: 'ast_white', kind: 'image', path: 'assets/white.ppm', duration: null, width: 160, height: 90 }],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [{ id: 'clp_w', assetId: 'ast_white', start: 0, duration: 1, in: 0, ...overrides }],
      },
    ],
  });
}

/** Decode every frame of an mp4 into packed rgb24 buffers. */
async function decodeFrames(video: string, width = 160, height = 90): Promise<Buffer[]> {
  const out = join(workDir, `raw-${Math.random().toString(36).slice(2)}.rgb`);
  await execFileAsync(ffmpegBin, [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    video,
    '-vf',
    'format=rgb24',
    '-f',
    'rawvideo',
    out,
  ]);
  const raw = await readFile(out);
  const size = width * height * 3;
  const frames: Buffer[] = [];
  for (let offset = 0; offset + size <= raw.length; offset += size) frames.push(raw.subarray(offset, offset + size));
  return frames;
}

/** Bright-pixel centroid and count of a frame (r+g+b > 450). */
function brightStats(frame: Buffer, width = 160, height = 90): { count: number; cx: number; cy: number } {
  let count = 0;
  let sx = 0;
  let sy = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 3;
      if (frame[i]! + frame[i + 1]! + frame[i + 2]! > 450) {
        count += 1;
        sx += x;
        sy += y;
      }
    }
  }
  return { count, cx: count ? sx / count : 0, cy: count ? sy / count : 0 };
}

async function renderFilm(name: string, project: Project): Promise<Buffer[]> {
  const dir = join(workDir, name);
  await mkdir(join(dir, 'assets'), { recursive: true });
  await writeFile(join(dir, 'assets', 'white.ppm'), whitePpm());
  const out = join(dir, 'out.mp4');
  await renderProject(project, { projectDir: dir, outPath: out });
  return decodeFrames(out);
}

beforeAll(async () => {
  const paths = await resolveFfmpeg();
  ffmpegBin = paths.ffmpeg;
  workDir = await mkdtemp(join(tmpdir(), 'xuemint-bezier-'));
});

afterAll(async () => {
  if (workDir) await rm(workDir, { recursive: true, force: true });
});

describe('bezier keyframe easing (real ffmpeg)', () => {
  it('matches the shared schema evaluator frame for frame on an opacity curve', async () => {
    const bezier: [number, number, number, number] = [0.8, 0.0, 0.4, 0.2];
    const keys: Keyframe[] = [
      { at: 0, value: 0.2, ease: 'linear' },
      { at: 1, value: 0.8, ease: 'linear', bezier },
    ];
    const project = makeProject({ opacity: 0.5, keyframes: { opacity: keys } });
    const frames = await renderFilm('opacity-bezier', project);
    expect(frames).toHaveLength(10);
    let largestError = 0;
    let maxLinearGap = 0;
    for (let i = 0; i < frames.length; i += 1) {
      const t = i / 10;
      const predicted = evaluateKeyframes(keys, 0.5, t);
      const frame = frames[i]!;
      const lum = frame[(45 * 160 + 80) * 3]!;
      const expected = 255 * predicted;
      const error = Math.abs(lum - expected);
      largestError = Math.max(largestError, error);
      const linear = 0.2 + 0.6 * t;
      maxLinearGap = Math.max(maxLinearGap, Math.abs(255 * predicted - 255 * linear));
    }
    /* The custom curve swings far from linear and ffmpeg follows the shared table. */
    expect(maxLinearGap).toBeGreaterThan(60);
    expect(largestError).toBeLessThan(14);
  }, 60_000);

  it('allows y-handle overshoot past the final value and settles back at the last key', async () => {
    const bezier: [number, number, number, number] = [0.25, 0.1, 0.4, 1.7];
    const keys: Keyframe[] = [
      { at: 0, value: 0.3, ease: 'linear' },
      { at: 1, value: 0.6, ease: 'linear', bezier },
    ];
    const project = makeProject({ scale: 0.2, keyframes: { x: keys } });
    const frames = await renderFilm('x-overshoot', project);
    expect(frames).toHaveLength(10);
    let overshot = false;
    for (let i = 0; i < frames.length; i += 1) {
      const t = i / 10;
      const progress = evaluateKeyframes([{ at: 0, value: 0, ease: 'linear' }, { at: 1, value: 1, ease: 'linear', bezier }], 0, t);
      if (progress > 1.1) overshot = true;
      const predictedX = 160 * evaluateKeyframes(keys, 0.5, t);
      const { cx, cy, count } = brightStats(frames[i]!);
      expect(count).toBeGreaterThan(400);
      expect(Math.abs(cx - predictedX)).toBeLessThan(3);
      expect(Math.abs(cy - 45)).toBeLessThan(2);
    }
    expect(overshot).toBe(true);
    /* At t=0.7 the curve pushes the box past its final 0.6 x position (~96 px). */
    const mid = brightStats(frames[7]!);
    expect(mid.cx).toBeGreaterThan(101);
    /* The last rendered frame (t = 0.9) is already coming back down from the overshoot peak. */
    const last = brightStats(frames[9]!);
    const predictedLast = 160 * evaluateKeyframes(keys, 0.5, 0.9);
    expect(Math.abs(last.cx - predictedLast)).toBeLessThan(2.5);
    expect(last.cx).toBeLessThan(mid.cx);
  }, 60_000);
});
