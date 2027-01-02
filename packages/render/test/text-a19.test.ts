import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CaptionStyleSchema, parseProject, type ClipText, type Project } from '@xuemint/schema';
import { compile, exportStill, resolveFfmpeg, type FfmpegPaths } from '../src/index.js';

const W = 320;
const H = 180;

function withText(
  value: string,
  extra: Partial<ClipText> = {},
  clip: Record<string, unknown> = {},
  background = '#0F1F1B',
): Project {
  return parseProject({
    schemaVersion: 1,
    id: 'prj_a19test1',
    name: 'A19',
    width: W,
    height: H,
    fps: 10,
    background,
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    tracks: [
      {
        id: 'trk_c1',
        kind: 'caption',
        clips: [
          {
            id: 'clp_cap',
            assetId: null,
            start: 0,
            duration: 1,
            in: 0,
            speed: 1,
            volume: 1,
            text: { value, align: 'center', fontSize: 70, bold: true, outlineWidth: 0, color: '#FFFFFF', ...extra },
            ...clip,
          },
        ],
      },
    ],
  });
}

function lines(ass: string): string[] {
  return ass.split('\n').filter((line) => line.startsWith('Dialogue:'));
}

function run(bin: string, args: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 32 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve(stdout);
    });
  });
}

async function pixels(ffmpeg: string, file: string): Promise<Buffer> {
  return run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', file, '-vf', 'format=rgb24', '-frames:v', '1', '-f', 'rawvideo', 'pipe:1']);
}

type Counter = (r: number, g: number, b: number) => boolean;

function count(data: Buffer, test: Counter): number {
  let total = 0;
  for (let i = 0; i + 2 < data.length; i += 3) {
    if (test(data[i]!, data[i + 1]!, data[i + 2]!)) total += 1;
  }
  return total;
}

function centroidRow(data: Buffer, test: Counter): { rows: number; ys: number } {
  let rows = 0;
  let ys = 0;
  const width = W;
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 3;
      if (test(data[i]!, data[i + 1]!, data[i + 2]!)) {
        rows += 1;
        ys += y;
      }
    }
  }
  return { rows, ys };
}

function spanX(data: Buffer, test: Counter): number {
  let min = W;
  let max = -1;
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const i = (y * W + x) * 3;
      if (test(data[i]!, data[i + 1]!, data[i + 2]!)) {
        if (x < min) min = x;
        if (x > max) max = x;
      }
    }
  }
  return max - min;
}

const white: Counter = (r, g, b) => r > 215 && g > 215 && b > 215;
const notBackground: Counter = (r, g, b) => Math.abs(r - 15) + Math.abs(g - 31) + Math.abs(b - 27) > 40;

let paths: FfmpegPaths;
let dir: string;

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-text-a19-'));
});

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('A19 effect documents', () => {
  it('layers glow, outline, frame, extrusion and split as separate events', () => {
    const glow = compile(withText('NEON', { glow: 8, glowColor: '#00E5FF', glowStrength: 1 }), { projectDir: '/tmp/film' });
    const glowLines = lines(glow.ass!);
    expect(glowLines).toHaveLength(3);
    expect(glowLines[0]).toContain('\\blur9.6');
    expect(glowLines[0]).toContain('\\1a&HFF&');
    expect(glowLines[0]!.startsWith('Dialogue: 0,')).toBe(true);
    expect(glowLines[2]!.startsWith('Dialogue: 20000,')).toBe(true);

    const frame = compile(withText('BLOCK', { frame: 'solid', frameColor: '#FFD166', framePadding: 16, frameWidth: 4 }), {
      projectDir: '/tmp/film',
    });
    const frameLines = lines(frame.ass!);
    expect(frameLines.length).toBeGreaterThan(2);
    expect(frameLines.some((line) => line.startsWith('Dialogue: 500000,') && line.includes('\\p1'))).toBe(true);
  });

  it('keeps the plain line on the neutral path', () => {
    const ass = compile(withText('PLAIN'), { projectDir: '/tmp/film' }).ass!;
    const plain = lines(ass);
    expect(plain).toHaveLength(1);
    expect(plain[0]!.endsWith(',,PLAIN')).toBe(true);
    expect(plain[0]).not.toContain('\\');
  });

  it('splits blended cues into one colour document and one silhouette document per mode', () => {
    const project = parseProject({
      ...withText('SCREEN', { textBlend: 'screen', color: '#FF5A5A' }),
      tracks: [
        {
          id: 'trk_c1',
          kind: 'caption',
          clips: [
            {
              id: 'clp_plain',
              assetId: null,
              start: 0,
              duration: 0.4,
              in: 0,
              speed: 1,
              volume: 1,
              text: { value: 'NORMAL', align: 'center', fontSize: 60 },
            },
            {
              id: 'clp_screen',
              assetId: null,
              start: 0.5,
              duration: 0.5,
              in: 0,
              speed: 1,
              volume: 1,
              text: { value: 'SCREEN', align: 'center', fontSize: 60, color: '#FF5A5A', textBlend: 'screen' },
            },
          ],
        },
      ],
    });
    const graph = compile(project, { projectDir: '/tmp/film' });
    expect(graph.ass).toContain('NORMAL');
    expect(graph.ass).not.toContain('SCREEN');
    expect(graph.assExtras).toHaveLength(2);
    const colour = graph.assExtras.find((doc) => doc.path.endsWith('captions-screen.ass'))!;
    const mask = graph.assExtras.find((doc) => doc.path.endsWith('captions-screen-mask.ass'))!;
    expect(colour.text).toContain('SCREEN');
    expect(colour.text).not.toContain('NORMAL');
    expect(colour.text).toContain('\\c&H005A5AFF&');
    expect(mask.text).not.toContain('5A5AFF&');
    expect(mask.text).toContain('\\c&H00FFFFFF&');
    expect(graph.filterComplex).toContain('blend=all_mode=screen:shortest=1');
    expect(graph.filterComplex).toContain('maskedmerge');
    expect(graph.filterComplex).toContain("lutrgb=r='(val-16)*255/219'");
  });

  it('drops the normal caption pass when every cue is blended', () => {
    const graph = compile(withText('ONLY', { textBlend: 'multiply' }), { projectDir: '/tmp/film' });
    expect(graph.ass).toBeNull();
    expect(graph.assExtras).toHaveLength(2);
    expect(graph.filterComplex).not.toContain('captions.ass');
    expect(graph.filterComplex).toContain("captions-multiply.ass");
    expect(graph.filterComplex).toContain('blend=all_mode=multiply:shortest=1');
  });

  it('steps a mask reveal into ten windows and clamps its clip to the canvas', () => {
    const ass = compile(withText('IRIS', { animation: 'iris' }), { projectDir: '/tmp/film' }).ass!;
    const dialogue = lines(ass);
    expect(dialogue).toHaveLength(10);
    expect(dialogue[0]).toContain('\\clip(1,m ');
    expect(dialogue[9]).not.toContain('\\clip(');
    expect(dialogue[0]).toContain('0:00:00.04,0:00:00.09');
    expect(dialogue[9]).toContain('0:00:00.45,0:00:01.00');
  });

  it('emits one event per glyph for textured or curved lines', () => {
    const ass = compile(withText('GRUNGE', { texture: 'grunge', textureStrength: 1 }), { projectDir: '/tmp/film' }).ass!;
    const dialogue = lines(ass);
    expect(dialogue).toHaveLength(6);
    const layers = dialogue.map((line) => Number(line.split(',')[0]!.replace('Dialogue: ', '')));
    expect(new Set(layers).size).toBe(6);
  });

  it('erodes the main glyph with a vector clip and condenses distressed glyphs', () => {
    const ass = compile(withText('GRUNGE', { texture: 'distress', textureStrength: 1 }), { projectDir: '/tmp/film' }).ass!;
    const dialogue = lines(ass);
    expect(dialogue).toHaveLength(6);
    for (const line of dialogue) {
      expect(line).toContain('\\clip(1,m ');
      const sx = Number(/\\fscx(\d+)/.exec(line)![1]);
      const sy = Number(/\\fscy(\d+)/.exec(line)![1]);
      expect(sx).toBeLessThan(sy);
    }
  });

  it('anchors a straight textured block like a plain line rather than on the margin', () => {
    const posOf = (ass: string) =>
      lines(ass).map((line) => {
        const match = /\\pos\((-?\d+),(-?\d+)\)/.exec(line)!;
        return { x: Number(match[1]), y: Number(match[2]) };
      });
    /* Bottom caption: block height 70 * 1.18 = 82.6, so the centre sits 41.3 above the 10 px margin.
       Grain jitters each glyph a few pixels, so allow 5 px. */
    const bottom = posOf(compile(withText('GRUNGE', { texture: 'grunge', textureStrength: 1 }), { projectDir: '/tmp/film' }).ass!);
    for (const { y } of bottom) expect(Math.abs(y - 129)).toBeLessThanOrEqual(5);
    /* Left-aligned block starts at the margin: first glyph centre = margin + advance / 2. */
    const left = posOf(
      compile(withText('GRUNGE', { texture: 'grunge', align: 'left' }), { projectDir: '/tmp/film' }).ass!,
    );
    const advance = 70 * 0.58;
    expect(Math.abs(Math.min(...left.map((entry) => entry.x)) - (10 + advance / 2))).toBeLessThanOrEqual(5);
    expect(Math.abs(Math.max(...left.map((entry) => entry.x)) - (10 + 6 * advance - advance / 2))).toBeLessThanOrEqual(5);
    /* Top caption: centre sits one half-block below the margin. */
    const topProject = withText('GRUNGE', { texture: 'grunge' });
    topProject.tracks[0] = { ...topProject.tracks[0]!, caption: CaptionStyleSchema.parse({ position: 'top' }) };
    const top = posOf(compile(topProject, { projectDir: '/tmp/film' }).ass!);
    for (const { y } of top) expect(Math.abs(y - 51)).toBeLessThanOrEqual(5);
  });
});

describe('real ffmpeg A19 text effects', () => {
  it('paints a cyan glow halo around the glyphs', async () => {
    const plain = await exportStill(withText('NEON'), { projectDir: dir, at: 0.5, outPath: join(dir, 'plain.png') });
    const glow = await exportStill(withText('NEON', { glow: 8, glowColor: '#00E5FF', glowStrength: 1 }), {
      projectDir: dir,
      at: 0.5,
      outPath: join(dir, 'glow.png'),
    });
    const halo: Counter = (r, g, b) => b > 130 && g > 90 && r < 130;
    const plainHalo = count(await pixels(paths.ffmpeg, plain.outPath), halo);
    const glowHalo = count(await pixels(paths.ffmpeg, glow.outPath), halo);
    expect(plainHalo).toBeLessThan(100);
    expect(glowHalo).toBeGreaterThan(500);
    expect(glowHalo).toBeGreaterThan(plainHalo * 5);
  }, 60_000);

  it('draws a second outline in its own colour', async () => {
    const still = await exportStill(
      withText('RING', { color: '#111111', outlineWidth: 2, outlineColor: '#FFFFFF', outline2Width: 6, outline2Color: '#FF3366' }),
      { projectDir: dir, at: 0.5, outPath: join(dir, 'outline2.png') },
    );
    const pink: Counter = (r, g, b) => r > 190 && g < 140 && b < 170 && b > 40;
    expect(count(await pixels(paths.ffmpeg, still.outPath), pink)).toBeGreaterThan(250);
  }, 60_000);

  it('draws solid and dashed frames around the text box', async () => {
    const solid = await exportStill(
      withText('BOX', { frame: 'solid', frameColor: '#FFD166', framePadding: 18, frameWidth: 6 }),
      { projectDir: dir, at: 0.5, outPath: join(dir, 'frame-solid.png') },
    );
    const dashed = await exportStill(
      withText('BOX', { frame: 'dashed', frameColor: '#FFD166', framePadding: 18, frameWidth: 6 }),
      { projectDir: dir, at: 0.5, outPath: join(dir, 'frame-dashed.png') },
    );
    const yellow: Counter = (r, g, b) => r > 200 && g > 160 && b < 140;
    const solidCount = count(await pixels(paths.ffmpeg, solid.outPath), yellow);
    const dashedCount = count(await pixels(paths.ffmpeg, dashed.outPath), yellow);
    expect(solidCount).toBeGreaterThan(500);
    expect(dashedCount).toBeGreaterThan(150);
    expect(dashedCount).toBeLessThan(solidCount * 0.8);
  }, 60_000);

  it('extrudes the text in the extrusion colour and splits its colour channels', async () => {
    const extruded = await exportStill(
      withText('3D', { fontSize: 90, extrude: 10, extrudeColor: '#FF5500', extrudeAngle: 45 }),
      { projectDir: dir, at: 0.5, outPath: join(dir, 'extrude.png') },
    );
    const orange: Counter = (r, g, b) => r > 190 && g > 40 && g < 150 && b < 90;
    expect(count(await pixels(paths.ffmpeg, extruded.outPath), orange)).toBeGreaterThan(120);

    const split = await exportStill(withText('SPLIT', { rgbSplit: 8, rgbAngle: 0, fontSize: 80 }), {
      projectDir: dir,
      at: 0.5,
      outPath: join(dir, 'split.png'),
    });
    const splitPixels = await pixels(paths.ffmpeg, split.outPath);
    const cyan: Counter = (r, g, b) => b > 170 && g > 170 && r < 130;
    const red: Counter = (r, g, b) => r > 190 && g < 100 && b < 100;
    expect(count(splitPixels, cyan)).toBeGreaterThan(90);
    expect(count(splitPixels, red)).toBeGreaterThan(90);
  }, 60_000);

  it('stacks multiple shadows and smears motion blur ghosts', async () => {
    const plain = await exportStill(withText('MOVE', { color: '#FFE066' }), { projectDir: dir, at: 0.5, outPath: join(dir, 'move-plain.png') });
    const shadow = await exportStill(withText('MOVE', { color: '#FFE066', shadowLayers: 4, shadowBlur: 3, shadowColor: '#000000' }), {
      projectDir: dir,
      at: 0.5,
      outPath: join(dir, 'move-shadow.png'),
    });
    const darkened: Counter = (r, g, b) => r + g + b < 55;
    const plainPixels = await pixels(paths.ffmpeg, plain.outPath);
    const shadowPixels = await pixels(paths.ffmpeg, shadow.outPath);
    expect(count(plainPixels, darkened)).toBeLessThan(100);
    expect(count(shadowPixels, darkened)).toBeGreaterThan(500);

    const blurred = await exportStill(withText('MOVE', { color: '#FFE066', motionBlur: 12, motionBlurAngle: 0 }), {
      projectDir: dir,
      at: 0.5,
      outPath: join(dir, 'move-blur.png'),
    });
    const blurredPixels = await pixels(paths.ffmpeg, blurred.outPath);
    expect(count(blurredPixels, notBackground)).toBeGreaterThan(count(plainPixels, notBackground) * 1.1);
  }, 60_000);

  it('draws grain per glyph for textured lines', async () => {
    const plain = await exportStill(withText('GRUNGE'), { projectDir: dir, at: 0.5, outPath: join(dir, 'grunge-plain.png') });
    const textured = await exportStill(withText('GRUNGE', { texture: 'grunge', textureStrength: 1 }), {
      projectDir: dir,
      at: 0.5,
      outPath: join(dir, 'grunge.png'),
    });
    const plainPixels = await pixels(paths.ffmpeg, plain.outPath);
    const texturedPixels = await pixels(paths.ffmpeg, textured.outPath);
    expect(count(texturedPixels, notBackground)).toBeGreaterThan(300);
    expect(texturedPixels.equals(plainPixels)).toBe(false);
  }, 60_000);

  it('cuts broken-fill holes into distressed text while keeping it legible', async () => {
    const plain = await exportStill(withText('ERODE'), { projectDir: dir, at: 0.5, outPath: join(dir, 'erode-plain.png') });
    const distressed = await exportStill(withText('ERODE', { texture: 'distress', textureStrength: 1 }), {
      projectDir: dir,
      at: 0.5,
      outPath: join(dir, 'erode.png'),
    });
    const lit: Counter = (r, g, b) => r > 100 && g > 100 && b > 100;
    const plainWhite = count(await pixels(paths.ffmpeg, plain.outPath), lit);
    const distressedWhite = count(await pixels(paths.ffmpeg, distressed.outPath), lit);
    expect(plainWhite).toBeGreaterThan(500);
    expect(distressedWhite).toBeGreaterThan(100);
    expect(distressedWhite).toBeLessThan(plainWhite * 0.9);
  }, 60_000);

  it('uncovers a mask reveal in steps and slides the text down for an exit', async () => {
    const iris = withText('IRIS', { animation: 'iris', fontSize: 80 });
    const early = await exportStill(iris, { projectDir: dir, at: 0.06, outPath: join(dir, 'iris-early.png') });
    const late = await exportStill(iris, { projectDir: dir, at: 0.7, outPath: join(dir, 'iris-late.png') });
    const earlyWhite = count(await pixels(paths.ffmpeg, early.outPath), white);
    const lateWhite = count(await pixels(paths.ffmpeg, late.outPath), white);
    expect(earlyWhite).toBeGreaterThan(0);
    expect(earlyWhite).toBeLessThan(1200);
    expect(lateWhite).toBeGreaterThan(earlyWhite * 2.5);

    const leave = withText('BYE', { exitAnimation: 'drop', exitDuration: 0.4, fontSize: 80 });
    const before = await exportStill(leave, { projectDir: dir, at: 0.3, outPath: join(dir, 'exit-before.png') });
    const during = await exportStill(leave, { projectDir: dir, at: 0.8, outPath: join(dir, 'exit-during.png') });
    const beforeBox = centroidRow(await pixels(paths.ffmpeg, before.outPath), notBackground);
    const duringBox = centroidRow(await pixels(paths.ffmpeg, during.outPath), notBackground);
    expect(duringBox.rows).toBeGreaterThan(0);
    expect(duringBox.ys / duringBox.rows).toBeGreaterThan(beforeBox.ys / beforeBox.rows + 4);
  }, 60_000);

  it('eases an entrance so a back-eased pop is larger than an ease-in one partway in', async () => {
    const easeIn = await exportStill(withText('POP', { animation: 'pop', easing: 'ease-in', fontSize: 80 }), {
      projectDir: dir,
      at: 0.11,
      outPath: join(dir, 'ease-in.png'),
    });
    const back = await exportStill(withText('POP', { animation: 'pop', easing: 'back', fontSize: 80 }), {
      projectDir: dir,
      at: 0.11,
      outPath: join(dir, 'ease-back.png'),
    });
    const easeInSpan = spanX(await pixels(paths.ffmpeg, easeIn.outPath), notBackground);
    const backSpan = spanX(await pixels(paths.ffmpeg, back.outPath), notBackground);
    expect(easeInSpan).toBeGreaterThan(10);
    expect(backSpan).toBeGreaterThan(easeInSpan * 1.4);
  }, 60_000);

  it('multiplies blended text against the picture instead of overwriting it', async () => {
    /* #C0C0C0 text on #808080: normal shows 192, multiply shows 192 * 128 / 255 = 96. */
    const normal = await exportStill(withText('MUL', { fontSize: 80, color: '#C0C0C0' }, {}, '#808080'), {
      projectDir: dir,
      at: 0.5,
      outPath: join(dir, 'blend-normal.png'),
    });
    const multiply = await exportStill(withText('MUL', { fontSize: 80, color: '#C0C0C0', textBlend: 'multiply' }, {}, '#808080'), {
      projectDir: dir,
      at: 0.5,
      outPath: join(dir, 'blend-multiply.png'),
    });
    const normalPixels = await pixels(paths.ffmpeg, normal.outPath);
    const multiplyPixels = await pixels(paths.ffmpeg, multiply.outPath);
    const grey = (value: number): Counter => (r, g, b) =>
      Math.abs(r - value) < 15 && Math.abs(g - value) < 15 && Math.abs(b - value) < 15;
    expect(count(normalPixels, grey(192))).toBeGreaterThan(300);
    expect(count(normalPixels, grey(96))).toBeLessThan(80);
    expect(count(multiplyPixels, grey(192))).toBeLessThan(80);
    expect(count(multiplyPixels, grey(96))).toBeGreaterThan(300);
    expect(count(multiplyPixels, grey(128))).toBeLessThan(count(normalPixels, grey(128)));
  }, 60_000);

  it('screens a mid-grey caption over a dark picture instead of overwriting it', async () => {
    /* #808080 over #404040: normal shows 128, screen shows 64 + 128 - 64 * 128 / 255 = 160. */
    const normal = await exportStill(withText('LIGHT', { fontSize: 80, color: '#808080' }, {}, '#404040'), {
      projectDir: dir,
      at: 0.5,
      outPath: join(dir, 'blend-screen-normal.png'),
    });
    const screen = await exportStill(withText('LIGHT', { fontSize: 80, textBlend: 'screen', color: '#808080' }, {}, '#404040'), {
      projectDir: dir,
      at: 0.5,
      outPath: join(dir, 'blend-screen.png'),
    });
    const normalPixels = await pixels(paths.ffmpeg, normal.outPath);
    const screenPixels = await pixels(paths.ffmpeg, screen.outPath);
    const grey = (value: number): Counter => (r, g, b) =>
      Math.abs(r - value) < 12 && Math.abs(g - value) < 12 && Math.abs(b - value) < 12;
    const base: Counter = (r, g, b) => Math.abs(r - 64) < 12 && Math.abs(g - 64) < 12 && Math.abs(b - 64) < 12;
    expect(count(normalPixels, base)).toBeGreaterThan(3000);
    expect(count(normalPixels, grey(128))).toBeGreaterThan(300);
    expect(count(normalPixels, grey(160))).toBeLessThan(80);
    expect(count(screenPixels, grey(160))).toBeGreaterThan(300);
    expect(count(screenPixels, grey(128))).toBeLessThan(400);
  }, 60_000);
});

