import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CaptionStyleSchema, parseProject, type ClipText, type Project, type TextAnimator, type TextSelector } from '@xuemint/schema';
import { captionsToAss, exportStill, resolveFfmpeg, type FfmpegPaths } from '../src/index.js';
import { caption, makeProject } from './fixtures.js';

const sel = (patch: Partial<TextSelector> = {}): TextSelector => ({
  type: 'range',
  start: 0,
  end: 100,
  offset: 0,
  advanced: false,
  ...patch,
});

const anim = (property: TextAnimator['property'], from: number, to: number, selector: Partial<TextSelector> = {}): TextAnimator => ({
  property,
  from,
  to,
  selector: sel(selector),
});

function withText(value: string, extra: Partial<ClipText> = {}, clip: Record<string, unknown> = {}): Project {
  const track = caption(value, 0, 1);
  Object.assign(track.clips[0]!, clip);
  track.clips[0]!.text = { ...track.clips[0]!.text!, ...extra };
  return makeProject({ tracks: [track] });
}

function placed(value: string, extra: Partial<ClipText> = {}): Project {
  const project = withText(value, { x: 0.05, y: 0.5, fontSize: 90, bold: true, outlineWidth: 0, color: '#FFFFFF', ...extra });
  project.tracks[0]!.clips[0]!.text!.align = 'left';
  return project;
}

function lines(ass: string): string[] {
  return ass.split('\n').filter((line) => line.startsWith('Dialogue:'));
}

describe('ASS text animators', () => {
  it('emits per-character tags for opacity, scale, rotation, blur and tracking', () => {
    const opacity = lines(
      captionsToAss(withText('AB', { animators: [anim('opacity', 0, 1, { type: 'chars', end: 50 })] }), { width: 320, height: 180 }),
    );
    expect(opacity).toHaveLength(1);
    expect(opacity[0]).toContain('{\\alpha&H00&}A{\\alpha&HFF&}B');

    const scale = lines(
      captionsToAss(withText('A B', { animators: [anim('scale', 0.5, 2, { type: 'words', start: 50 })] }), { width: 320, height: 180 }),
    );
    expect(scale[0]).toContain('{\\fscx50\\fscy50}A{\\fscx50\\fscy50} {\\fscx200\\fscy200}B');

    const rotation = lines(
      captionsToAss(withText('A B', { animators: [anim('rotation', 0, 45, { type: 'words', start: 50 })] }), { width: 320, height: 180 }),
    );
    expect(rotation[0]).toContain('{\\frz0}A{\\frz0} {\\frz45}B');

    const blur = lines(
      captionsToAss(withText('A B', { animators: [anim('blur', 0, 8, { type: 'words', start: 50 })] }), { width: 320, height: 180 }),
    );
    expect(blur[0]).toContain('{\\blur0}A{\\blur0} {\\blur8}B');

    const tracking = lines(
      captionsToAss(withText('A B', { animators: [anim('tracking', 0, 30, { type: 'words', start: 50 })] }), { width: 320, height: 180 }),
    );
    expect(tracking[0]).toContain('{\\fsp0}A{\\fsp0} {\\fsp30}B');
  });

  it('ramps the opacity across words when the selector is advanced', () => {
    const ass = captionsToAss(
      withText('A B C D', { animators: [anim('opacity', 0, 1, { type: 'words', advanced: true })] }),
      { width: 320, height: 180 },
    );
    const dialogue = lines(ass)[0]!;
    /* Weights 0.125, 0.375, 0.625, 0.875 become alpha bytes DF, 9F, 60, 20. */
    expect(dialogue).toContain('{\\alpha&HDF&}A');
    expect(dialogue).toContain('{\\alpha&H9F&}B');
    expect(dialogue).toContain('{\\alpha&H60&}C');
    expect(dialogue).toContain('{\\alpha&H20&}D');
  });

  it('routes x and y animators through per-glyph events with shifted positions', () => {
    const base = placed('A B', { animators: [anim('x', 0, 0, { type: 'words', start: 50 })] });
    const identity = lines(captionsToAss(base, { width: 320, height: 180 }));
    expect(identity).toHaveLength(2);
    const moved = lines(
      captionsToAss(placed('A B', { animators: [anim('x', 0, 40, { type: 'words', start: 50 })] }), { width: 320, height: 180 }),
    );
    expect(moved).toHaveLength(2);
    const posOf = (line: string) => {
      const match = /\\pos\((-?\d+),(-?\d+)\)/.exec(line);
      return { x: Number(match![1]), y: Number(match![2]) };
    };
    expect(posOf(moved[0]!).x).toBe(posOf(identity[0]!).x);
    expect(posOf(moved[1]!).x - posOf(identity[1]!).x).toBe(40);
    expect(posOf(moved[1]!).y).toBe(posOf(identity[1]!).y);

    const lifted = lines(
      captionsToAss(placed('A B', { animators: [anim('y', 0, -40, { type: 'words', start: 50 })] }), { width: 320, height: 180 }),
    );
    expect(posOf(lifted[0]!).y).toBe(posOf(identity[0]!).y);
    expect(posOf(lifted[1]!).y - posOf(identity[1]!).y).toBe(-40);
  });

  it('inherits track animators and lets clip animators override them', () => {
    const track = caption('AB', 0, 1);
    track.caption = CaptionStyleSchema.parse({ animators: [anim('opacity', 0, 1, { type: 'chars', end: 50 })] });
    const inherited = makeProject({ tracks: [track] });
    expect(lines(captionsToAss(inherited, { width: 320, height: 180 }))[0]).toContain('{\\alpha&H00&}A{\\alpha&HFF&}B');

    const own = makeProject({ tracks: [track] });
    own.tracks[0]!.clips[0]!.text = { ...own.tracks[0]!.clips[0]!.text!, animators: [anim('opacity', 1, 0, { type: 'chars', end: 50 })] };
    expect(lines(captionsToAss(own, { width: 320, height: 180 }))[0]).toContain('{\\alpha&HFF&}A{\\alpha&H00&}B');
  });

  it('keeps a plain line when no animator is set', () => {
    const ass = captionsToAss(withText('AB', { animators: [] }), { width: 320, height: 180 });
    expect(lines(ass)).toHaveLength(1);
    expect(lines(ass)[0]).not.toContain('\\alpha&H');
  });
});

function run(bin: string, args: string[]): Promise<{ stdout: Buffer; stderr: Buffer }> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 32 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve({ stdout, stderr });
    });
  });
}

async function rgb(ffmpeg: string, file: string): Promise<Buffer> {
  const { stdout } = await run(ffmpeg, [
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    file,
    '-vf',
    'format=rgb24',
    '-frames:v',
    '1',
    '-f',
    'rawvideo',
    'pipe:1',
  ]);
  return stdout;
}

type Box = { count: number; cx: number; cy: number; w: number; h: number; pure: number; mid: number };

function box(pixels: Buffer, width: number, height: number, x0 = 0, x1 = width): Box {
  let count = 0;
  let sumX = 0;
  let sumY = 0;
  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;
  let pure = 0;
  let mid = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const i = (y * width + x) * 3;
      const r = pixels[i]!;
      const g = pixels[i + 1]!;
      const b = pixels[i + 2]!;
      if (r > 180 && g > 180 && b > 180) {
        count += 1;
        sumX += x;
        sumY += y;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      if (r > 240 && g > 240 && b > 240) pure += 1;
      if (r > 60 && r < 200) mid += 1;
    }
  }
  return {
    count,
    cx: count > 0 ? sumX / count : 0,
    cy: count > 0 ? sumY / count : 0,
    w: maxX - minX + 1,
    h: maxY - minY + 1,
    pure,
    mid,
  };
}

let paths: FfmpegPaths;
let dir: string;

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-text-a29-'));
});

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('real ffmpeg A29 text animators', () => {
  it('fades the selected characters out and leaves the rest solid', async () => {
    const plain = await exportStill(placed('AB'), { projectDir: dir, at: 0.5, outPath: join(dir, 'plain.png') });
    const plainPixels = await rgb(paths.ffmpeg, plain.outPath);
    expect(box(plainPixels, 320, 180, 0, 72).count).toBeGreaterThan(500);
    expect(box(plainPixels, 320, 180, 72, 160).count).toBeGreaterThan(500);

    const faded = await exportStill(
      placed('AB', { animators: [anim('opacity', 0, 1, { type: 'chars', end: 50 })] }),
      { projectDir: dir, at: 0.5, outPath: join(dir, 'opacity.png') },
    );
    const fadedPixels = await rgb(paths.ffmpeg, faded.outPath);
    expect(box(fadedPixels, 320, 180, 0, 72).count).toBeGreaterThan(500);
    expect(box(fadedPixels, 320, 180, 72, 160).count).toBeLessThan(20);
  }, 60_000);

  it('scales a glyph up and down', async () => {
    const plain = await exportStill(placed('A'), { projectDir: dir, at: 0.5, outPath: join(dir, 'scale-plain.png') });
    const plainCount = box(await rgb(paths.ffmpeg, plain.outPath), 320, 180).count;
    const small = await exportStill(placed('A', { animators: [anim('scale', 0.5, 0.5)] }), {
      projectDir: dir,
      at: 0.5,
      outPath: join(dir, 'scale-small.png'),
    });
    const big = await exportStill(placed('A', { animators: [anim('scale', 2, 2)] }), {
      projectDir: dir,
      at: 0.5,
      outPath: join(dir, 'scale-big.png'),
    });
    expect(box(await rgb(paths.ffmpeg, small.outPath), 320, 180).count).toBeLessThan(plainCount * 0.5);
    expect(box(await rgb(paths.ffmpeg, big.outPath), 320, 180).count).toBeGreaterThan(plainCount * 2);
  }, 60_000);

  it('turns a tall glyph on its side with a rotation animator', async () => {
    const plain = await exportStill(placed('I'), { projectDir: dir, at: 0.5, outPath: join(dir, 'rot-plain.png') });
    const upright = box(await rgb(paths.ffmpeg, plain.outPath), 320, 180);
    expect(upright.h).toBeGreaterThan(upright.w * 2);
    const turned = await exportStill(placed('I', { animators: [anim('rotation', 0, 90)] }), {
      projectDir: dir,
      at: 0.5,
      outPath: join(dir, 'rot-turned.png'),
    });
    const flat = box(await rgb(paths.ffmpeg, turned.outPath), 320, 180);
    expect(flat.w).toBeGreaterThan(flat.h * 2);
  }, 60_000);

  it('softens a glyph with a blur animator', async () => {
    const plain = await exportStill(placed('A'), { projectDir: dir, at: 0.5, outPath: join(dir, 'blur-plain.png') });
    const sharp = box(await rgb(paths.ffmpeg, plain.outPath), 320, 180);
    const blurred = await exportStill(placed('A', { animators: [anim('blur', 0, 8)] }), {
      projectDir: dir,
      at: 0.5,
      outPath: join(dir, 'blurred.png'),
    });
    const soft = box(await rgb(paths.ffmpeg, blurred.outPath), 320, 180);
    expect(sharp.pure).toBeGreaterThan(500);
    expect(soft.pure).toBeLessThan(sharp.pure * 0.2);
    expect(soft.mid).toBeGreaterThan(sharp.mid * 4);
  }, 60_000);

  it('opens the gap between letters with a tracking animator', async () => {
    const plain = await exportStill(placed('AB'), { projectDir: dir, at: 0.5, outPath: join(dir, 'track-plain.png') });
    const plainPixels = await rgb(paths.ffmpeg, plain.outPath);
    const plainGap = box(plainPixels, 320, 180, 72, 160).cx - box(plainPixels, 320, 180, 0, 72).cx;
    const spaced = await exportStill(placed('AB', { animators: [anim('tracking', 0, 30)] }), {
      projectDir: dir,
      at: 0.5,
      outPath: join(dir, 'track-spaced.png'),
    });
    const spacedPixels = await rgb(paths.ffmpeg, spaced.outPath);
    const spacedGap = box(spacedPixels, 320, 180, 72, 220).cx - box(spacedPixels, 320, 180, 0, 72).cx;
    expect(spacedGap - plainGap).toBeGreaterThan(24);
  }, 60_000);

  it('moves the selected word with x and y animators', async () => {
    const identity = await exportStill(placed('A B', { animators: [anim('x', 0, 0, { type: 'words', start: 50 })] }), {
      projectDir: dir,
      at: 0.5,
      outPath: join(dir, 'xy-identity.png'),
    });
    const identityPixels = await rgb(paths.ffmpeg, identity.outPath);
    const baseA = box(identityPixels, 320, 180, 0, 100);
    const baseB = box(identityPixels, 320, 180, 100, 200);

    const shifted = await exportStill(placed('A B', { animators: [anim('x', 0, 40, { type: 'words', start: 50 })] }), {
      projectDir: dir,
      at: 0.5,
      outPath: join(dir, 'xy-x.png'),
    });
    const shiftedPixels = await rgb(paths.ffmpeg, shifted.outPath);
    expect(box(shiftedPixels, 320, 180, 0, 100).cx).toBeCloseTo(baseA.cx, 0);
    expect(box(shiftedPixels, 320, 180, 100, 240).cx - baseB.cx).toBeGreaterThan(36);

    const lifted = await exportStill(placed('A B', { animators: [anim('y', 0, -40, { type: 'words', start: 50 })] }), {
      projectDir: dir,
      at: 0.5,
      outPath: join(dir, 'xy-y.png'),
    });
    const liftedPixels = await rgb(paths.ffmpeg, lifted.outPath);
    expect(box(liftedPixels, 320, 180, 0, 100).cy).toBeCloseTo(baseA.cy, 0);
    expect(baseB.cy - box(liftedPixels, 320, 180, 100, 200).cy).toBeGreaterThan(36);
  }, 60_000);
});

describe('A29 animator documents still parse', () => {
  it('keeps a project with animators valid through parseProject', () => {
    const project = parseProject({
      schemaVersion: 4,
      id: 'prj_a29',
      name: 'A29',
      width: 320,
      height: 180,
      fps: 30,
      background: '#000000',
      revision: 0,
      updatedAt: '2026-01-01T00:00:00.000Z',
      tracks: [
        {
          id: 'trk_1',
          kind: 'caption',
          clips: [
            {
              id: 'clp_1',
              start: 0,
              duration: 1,
              text: { value: 'Hi', animators: [anim('opacity', 0, 1, { type: 'chars', advanced: true })] },
            },
          ],
        },
      ],
    });
    expect(project.tracks[0]!.clips[0]!.text!.animators).toHaveLength(1);
  });
});
