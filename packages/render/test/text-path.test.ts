import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_TEXT_PATH, type ClipText, type Project, type TextPath } from '@xuemint/schema';
import { assColor, captionsToAss, exportStill, resolveFfmpeg, type FfmpegPaths } from '../src/index.js';
import { caption, makeProject } from './fixtures.js';

function withText(value: string, extra: Partial<ClipText> = {}, clip: Record<string, unknown> = {}): Project {
  const track = caption(value, 0, 1);
  Object.assign(track.clips[0]!, clip);
  track.clips[0]!.text = { ...track.clips[0]!.text!, ...extra };
  return makeProject({ tracks: [track] });
}

function lines(ass: string): string[] {
  return ass.split('\n').filter((line) => line.startsWith('Dialogue:'));
}

function positions(ass: string): { x: number; y: number }[] {
  return lines(ass).map((line) => {
    const match = /\\an5\\pos\((-?\d+),(-?\d+)\)/.exec(line);
    if (match === null) throw new Error(`No glyph position in: ${line}`);
    return { x: Number(match[1]), y: Number(match[2]) };
  });
}

function rotations(ass: string): number[] {
  return lines(ass).map((line) => Number(/\\frz(-?[\d.]+)/.exec(line)?.[1] ?? 0));
}

const horizontal: TextPath = [
  { x: 0.1, y: 0.5 },
  { x: 0.9, y: 0.5 },
];

const diagonal: TextPath = [
  { x: 0.1, y: 0.15 },
  { x: 0.9, y: 0.85 },
];

describe('ASS text on path', () => {
  it('emits one positioned glyph event per character along a normalized polyline', () => {
    const ass = captionsToAss(
      withText('ABC', { fontSize: 40, outlineWidth: 0, path: horizontal }, { start: 0, duration: 1 }),
      { width: 320, height: 180 },
    );
    const dialogue = lines(ass);
    expect(dialogue).toHaveLength(3);
    const pos = positions(ass);
    expect(pos).toEqual([
      { x: 137, y: 90 },
      { x: 160, y: 90 },
      { x: 183, y: 90 },
    ]);
    for (const line of dialogue) {
      expect(line).toContain('\\an5');
      expect(line).not.toContain('\\frz');
    }
    expect(dialogue.map((line) => line.slice(-1)).join('')).toBe('ABC');
    /* Each glyph gets its own layer so libass does not merge the events. */
    const layers = dialogue.map((line) => Number(line.split(',')[0]!.replace('Dialogue: ', '')));
    expect(new Set(layers).size).toBe(3);
    expect(layers.every((layer) => layer > 0)).toBe(true);
  });

  it('turns every glyph to the path tangent and uses the path bbox centre as anchor', () => {
    const arch = captionsToAss(
      withText('ABCDE', { fontSize: 80, outlineWidth: 0, path: DEFAULT_TEXT_PATH }, { start: 0, duration: 1 }),
      { width: 320, height: 180 },
    );
    const pos = positions(arch);
    expect(pos).toHaveLength(5);
    const rots = rotations(arch);
    expect(pos[2]!.y).toBeLessThan(pos[0]!.y - 8);
    expect(pos[2]!.y).toBeLessThan(pos[4]!.y - 8);
    expect(rots[0]!).toBeLessThan(0);
    expect(rots[4]!).toBeGreaterThan(0);
    expect(Math.abs(rots[2]!)).toBeLessThan(1);

    const down = captionsToAss(
      withText('AB', {
        fontSize: 40,
        outlineWidth: 0,
        path: [
          { x: 0.5, y: 0.1 },
          { x: 0.5, y: 0.9 },
        ],
      }),
      { width: 320, height: 180 },
    );
    expect(rotations(down)).toEqual([90, 90]);
    expect(positions(down).map((entry) => entry.x)).toEqual([160, 160]);
    expect(positions(down)[1]!.y).toBeGreaterThan(positions(down)[0]!.y);
  });

  it('replaces curve and the x/y anchor when a path is set', () => {
    const pathAss = captionsToAss(
      withText('ABC', { fontSize: 40, outlineWidth: 0, curve: 90, x: 0.2, y: 0.2, path: horizontal }, { start: 0, duration: 1 }),
      { width: 320, height: 180 },
    );
    const pathPos = positions(pathAss);
    expect(pathPos).toHaveLength(3);
    expect(pathPos.every((entry) => entry.y === 90)).toBe(true);
    expect(pathPos.map((entry) => entry.x)).toEqual([137, 160, 183]);

    const curveAss = captionsToAss(
      withText('ABC', { fontSize: 40, outlineWidth: 0, curve: 90, x: 0.2, y: 0.2 }, { start: 0, duration: 1 }),
      { width: 320, height: 180 },
    );
    const curvePos = positions(curveAss);
    expect(curvePos).toHaveLength(3);
    /* Without a path the old arc still places the middle higher at the x/y anchor. */
    expect(curvePos[1]!.y).toBeLessThan(curvePos[0]!.y);
    expect(Math.max(...curvePos.map((entry) => entry.y))).toBeLessThan(90);
  });

  it('keeps scale and rotation on path glyphs and ignores alignment/margins', () => {
    const ass = captionsToAss(
      withText(
        'A',
        { fontSize: 40, outlineWidth: 0, align: 'left', path: diagonal },
        { start: 0, duration: 1, scale: 2, rotation: 15 },
      ),
      { width: 320, height: 180 },
    );
    const line = lines(ass)[0]!;
    expect(line).toContain('\\fscx200\\fscy200');
    /* Diagonal tangent is 26.21 degrees on the 2:1 canvas, plus the clip's 15 degrees. */
    expect(line).toMatch(/\\frz41\.21/);
    const [pos] = positions(ass);
    expect(pos).toEqual({ x: 160, y: 90 });
  });

  it('keeps gradient, inline runs and token reveal timing on path glyphs', () => {
    const ass = captionsToAss(
      withText(
        'AB',
        {
          fontSize: 40,
          outlineWidth: 0,
          path: horizontal,
          animation: 'typewriter',
          reveal: 'letters',
          revealInterval: 0.4,
          runs: [{ start: 1, end: 2, color: '#00FF00' }],
          color: '#FF0000',
          fill: 'gradient',
          fillColor2: '#0000FF',
          fillAngle: 180,
        },
        { start: 0, duration: 1 },
      ),
      { width: 320, height: 180 },
    );
    const dialogue = lines(ass);
    expect(dialogue).toHaveLength(2);
    expect(dialogue[0]).toContain('\\t(0,10,\\alpha&H00&)');
    expect(dialogue[1]).toContain('\\t(400,410,\\alpha&H00&)');
    expect(dialogue[1]).toContain(`\\c${assColor('#00FF00')}&`);
    expect(dialogue[0]).not.toEqual(dialogue[1]);
  });

  it('leaves curve caption glyphs unchanged when path is absent or explicitly null', () => {
    for (const path of [undefined, null]) {
      const ass = captionsToAss(
        withText('ABC', { fontSize: 40, outlineWidth: 0, curve: 60, ...(path === undefined ? {} : { path }) }, { start: 0, duration: 1 }),
        { width: 320, height: 180 },
      );
      const pos = positions(ass);
      expect(pos).toHaveLength(3);
      expect(pos[1]!.y).toBeLessThan(pos[0]!.y);
      expect(rotations(ass)[0]!).toBeLessThan(0);
    }
  });
});

function run(bin: string, args: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 32 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve(stdout);
    });
  });
}

async function rgb(ffmpeg: string, file: string): Promise<Buffer> {
  return run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', file, '-vf', 'format=rgb24', '-frames:v', '1', '-f', 'rawvideo', 'pipe:1']);
}

function whiteCentroid(pixels: Buffer, width: number, height: number, x0: number, x1: number): { cy: number; count: number } {
  let count = 0;
  let sum = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const i = (y * width + x) * 3;
      if (pixels[i]! > 180 && pixels[i + 1]! > 180 && pixels[i + 2]! > 180) {
        count += 1;
        sum += y;
      }
    }
  }
  return { cy: count > 0 ? sum / count : height, count };
}

let paths: FfmpegPaths;
let dir: string;

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-text-a32-'));
});

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('real ffmpeg A32 text on path', () => {
  it('draws glyphs along a descending diagonal path', async () => {
    const project = withText(
      'MMMMMM',
      { fontSize: 44, bold: true, outlineWidth: 0, color: '#FFFFFF', path: diagonal },
      { start: 0, duration: 1 },
    );
    const still = await exportStill(project, { projectDir: dir, at: 0.5, outPath: join(dir, 'path-diagonal.png') });
    const pixels = await rgb(paths.ffmpeg, still.outPath);
    const left = whiteCentroid(pixels, 320, 180, 25, 105);
    const right = whiteCentroid(pixels, 320, 180, 215, 300);
    expect(left.count).toBeGreaterThan(120);
    expect(right.count).toBeGreaterThan(120);
    /* The path descends left to right, so the right glyphs sit visibly lower (larger y). */
    expect(right.cy).toBeGreaterThan(left.cy + 30);
  }, 60_000);

  it('draws an arch path so the middle sits higher than the ends', async () => {
    const arch: TextPath = [
      { x: 0.08, y: 0.75 },
      { x: 0.5, y: 0.25 },
      { x: 0.92, y: 0.75 },
    ];
    const project = withText(
      'WWWWW',
      { fontSize: 60, bold: true, outlineWidth: 0, color: '#FFFFFF', path: arch },
      { start: 0, duration: 1 },
    );
    const still = await exportStill(project, { projectDir: dir, at: 0.5, outPath: join(dir, 'path-arch.png') });
    const pixels = await rgb(paths.ffmpeg, still.outPath);
    const left = whiteCentroid(pixels, 320, 180, 55, 115);
    const middle = whiteCentroid(pixels, 320, 180, 140, 180);
    const right = whiteCentroid(pixels, 320, 180, 205, 265);
    expect(left.count).toBeGreaterThan(100);
    expect(middle.count).toBeGreaterThan(100);
    expect(right.count).toBeGreaterThan(100);
    expect(middle.cy).toBeLessThan(left.cy - 15);
    expect(middle.cy).toBeLessThan(right.cy - 15);
  }, 60_000);
});
