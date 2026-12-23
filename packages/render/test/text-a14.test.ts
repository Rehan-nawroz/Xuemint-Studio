import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GLITCH_STEPS, TEXT_ANIMATIONS, parseProject, type ClipText, type Project } from '@xuemint/schema';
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

function placed(value: string, extra: Partial<ClipText>, clip: Record<string, unknown> = {}): Project {
  const project = withText(value, { x: 0.05, y: 0.5, ...extra }, { start: 0, duration: 1, ...clip });
  const first = project.tracks[0]!.clips[0]!;
  first.text!.align = 'left';
  return project;
}

describe('ASS token reveal animations', () => {
  it('types letters with a hard alpha switch and no whole-line fade', () => {
    const ass = captionsToAss(
      withText('ABC', { animation: 'typewriter', reveal: 'letters', revealInterval: 0.3 }, { start: 0, duration: 1 }),
      { width: 320, height: 180 },
    );
    const dialogue = lines(ass)[0]!;
    expect(dialogue).not.toContain('\\fad(');
    expect(dialogue).toContain('{\\alpha&HFF&\\t(0,10,\\alpha&H00&)}A');
    expect(dialogue).toContain('{\\alpha&HFF&\\t(300,310,\\alpha&H00&)}B');
    expect(dialogue).toContain('{\\alpha&HFF&\\t(600,610,\\alpha&H00&)}C');
    expect(dialogue).not.toContain('\\t(0,100,');
  });

  it('starts karaoke words in the line colour and switches them to the highlight', () => {
    const ass = captionsToAss(
      withText('ONE TWO', {
        animation: 'karaoke',
        reveal: 'words',
        revealInterval: 0.35,
        color: '#FFFFFF',
        highlightColor: '#00FF00',
      }),
      { width: 320, height: 180 },
    );
    const dialogue = lines(ass)[0]!;
    expect(dialogue).not.toContain('\\fad(');
    expect(dialogue).toContain(
      `{\\c${assColor('#FFFFFF')}&\\t(0,10,\\c${assColor('#00FF00')}&)}ONE `,
    );
    expect(dialogue).toContain(
      `{\\c${assColor('#FFFFFF')}&\\t(350,360,\\c${assColor('#00FF00')}&)}TWO`,
    );
  });

  it('animates each token for wave, bounce, elastic and scatter when a reveal is set', () => {
    for (const animation of ['wave', 'bounce', 'elastic', 'scatter'] as const) {
      const ass = captionsToAss(
        withText('AB CD', { animation, reveal: 'words', revealInterval: 0.2 }, { start: 0, duration: 1 }),
        { width: 320, height: 180 },
      );
      const dialogue = lines(ass)[0]!;
      /* Animated tokens drive their own alpha, so there is no line-level fade. */
      expect(dialogue, animation).not.toContain('\\fad(');
      expect(dialogue, animation).toContain('\\t(0,');
      expect(dialogue, animation).toContain('\\t(200,');
    }
    const wave = captionsToAss(
      withText('AB CD', { animation: 'wave', reveal: 'words', revealInterval: 0.2 }, { start: 0, duration: 1 }),
      { width: 320, height: 180 },
    );
    expect(lines(wave)[0]).toContain('\\frz-10\\fscx84\\fscy84');
    expect(lines(wave)[0]).toContain('\\frz7\\fscx108\\fscy108');
  });

  it('scatters tokens deterministically from the shared seed', () => {
    const doc = () =>
      withText('A B', { animation: 'scatter', reveal: 'words', revealInterval: 0.2 }, { start: 0, duration: 1 });
    const first = captionsToAss(doc(), { width: 320, height: 180 });
    const second = captionsToAss(doc(), { width: 320, height: 180 });
    expect(first).toBe(second);
    const dialogue = lines(first)[0]!;
    const starts = [...dialogue.matchAll(/\\frz(-?\d+)\\fscx(\d+)\\fscy(\d+)/g)].map((match) => match[0]);
    expect(starts.length).toBeGreaterThanOrEqual(2);
    expect(starts[0]).not.toBe(starts[1]);
  });

  it('keeps per-token reveal inside gradient bands for a karaoke fill', () => {
    const ass = captionsToAss(
      withText('AB', {
        animation: 'karaoke',
        reveal: 'letters',
        revealInterval: 0.2,
        color: '#FF0000',
        fill: 'gradient',
        fillColor2: '#0000FF',
        fillAngle: 180,
        highlightColor: '#00FF00',
      }),
      { width: 320, height: 180 },
    );
    const dialogue = lines(ass);
    expect(dialogue.length).toBe(32);
    expect(dialogue[0]).toContain(`\\c${assColor('#00FF00')}&`);
  });
});

describe('ASS line animations and glitch', () => {
  it('slides in from the matching direction', () => {
    const em = 90;
    for (const [animation, start, destination] of [
      ['slide-left', 160 + em * 0.6, 160],
      ['slide-right', 160 - em * 0.6, 160],
      ['slide-up', 90 + em * 0.5, 90],
      ['slide-down', 90 - em * 0.5, 90],
      ['rise', 90 + em * 0.24, 90],
      ['drop', 90 - em * 0.24, 90],
      ['bounce', 90 - em * 0.35, 90],
    ] as const) {
      const ass = captionsToAss(
        withText('X', { animation, fontSize: em, x: 0.5, y: 0.5 }, { start: 0, duration: 1 }),
        { width: 320, height: 180 },
      );
      const dialogue = lines(ass)[0]!;
      const horizontal = animation === 'slide-left' || animation === 'slide-right';
      const expected = horizontal
        ? `\\move(${Math.round(start)},90,${destination},90,0,450)`
        : `\\move(160,${Math.round(start)},160,${destination},0,450)`;
      expect(dialogue, animation).toContain(expected);
    }
  });

  it('flips, spins, swings, bounces, wipes, shutters and focuses over the entrance', () => {
    const flip = captionsToAss(withText('X', { animation: 'flip', fontSize: 80 }), { width: 320, height: 180 });
    expect(lines(flip)[0]).toContain('\\fry90\\t(0,450,\\fry0)');

    const spin = captionsToAss(withText('X', { animation: 'spin', fontSize: 80 }, { rotation: 12 }), {
      width: 320,
      height: 180,
    });
    expect(lines(spin)[0]).toContain('\\frz-168\\fscx50\\fscy50');
    expect(lines(spin)[0]).toContain('\\t(0,450,\\frz12\\fscx100\\fscy100)');

    const swing = captionsToAss(withText('X', { animation: 'swing', fontSize: 80 }), { width: 320, height: 180 });
    expect(lines(swing)[0]).toContain('\\frz-14');
    expect(lines(swing)[0]).toContain('\\frz5');
    expect(lines(swing)[0]).toContain('\\t(306,450,\\frz0)');

    const elastic = captionsToAss(withText('X', { animation: 'elastic', fontSize: 80 }), {
      width: 320,
      height: 180,
    });
    expect(lines(elastic)[0]).toContain('\\fscx35\\fscy35');
    expect(lines(elastic)[0]).toContain('\\fscx128\\fscy128');
    expect(lines(elastic)[0]).toContain('\\t(387,450,\\fscx100\\fscy100)');

    const wipe = captionsToAss(withText('WIPE', { animation: 'wipe', fontSize: 80 }), {
      width: 320,
      height: 180,
    });
    expect(lines(wipe)[0]).toMatch(/\\clip\(\d+,\d+,\d+,\d+\)\\t\(0,450,\\clip\(/);
    const shutter = captionsToAss(withText('WIPE', { animation: 'shutter', fontSize: 80 }), {
      width: 320,
      height: 180,
    });
    /* The shutter starts with a zero-height clip and opens downward. */
    const startClip = lines(shutter)[0]!.match(/\\clip\((\d+),(\d+),(\d+),(\d+)\)\\t/)!;
    expect(startClip[2]).toBe(startClip[4]);

    const focus = captionsToAss(withText('X', { animation: 'focus', fontSize: 80 }), { width: 320, height: 180 });
    expect(lines(focus)[0]).toContain('\\blur14\\fscx108\\fscy108');
    expect(lines(focus)[0]).toContain('\\t(0,450,\\blur0\\fscx100\\fscy100)');
  });

  it('cycles a karaoke line through its highlight colour when reveal is off', () => {
    const ass = captionsToAss(
      withText('NOW', { animation: 'karaoke', color: '#FFFFFF', highlightColor: '#FFD166' }),
      { width: 320, height: 180 },
    );
    const dialogue = lines(ass)[0]!;
    expect(dialogue).toContain(`\\c${assColor('#FFD166')}&`);
    expect(dialogue).toContain(`\\t(0,158,\\c${assColor('#FFFFFF')}&)`);
  });

  it('flickers through the stepped alphas of the shared glitch table', () => {
    const ass = captionsToAss(withText('X', { animation: 'flicker', fontSize: 80 }), { width: 320, height: 180 });
    const dialogue = lines(ass)[0]!;
    expect(dialogue).not.toContain('\\fad(');
    for (let index = 1; index < GLITCH_STEPS.length; index++) {
      expect(dialogue).toContain(`\\t(${index * Math.round((450 * 0.6) / (GLITCH_STEPS.length - 1))},`);
    }
  });

  it('emits one jittered event per glitch step and settles on the true position', () => {
    const ass = captionsToAss(
      withText('X', { animation: 'glitch', fontSize: 100, x: 0.5, y: 0.5 }, { start: 0, duration: 1 }),
      { width: 320, height: 180 },
    );
    const dialogue = lines(ass);
    expect(dialogue).toHaveLength(GLITCH_STEPS.length);
    const starts = dialogue.map((line) => line.split(',')[1]);
    const ends = dialogue.map((line) => line.split(',')[2]);
    /* Steps are contiguous: each starts where the previous ended. */
    for (let index = 1; index < dialogue.length; index++) {
      expect(starts[index]).toBe(ends[index - 1]);
    }
    expect(dialogue[0]).toContain('\\pos(138,94)');
    expect(dialogue[dialogue.length - 1]).toContain('\\pos(160,90)');
    expect(dialogue[dialogue.length - 1]).toContain('0:00:01.00');
    expect(dialogue.join('\n')).not.toContain('\\move(');
    expect(dialogue[0]).toContain('\\alpha&H');
  });

  it('keeps the plain dialogue line for a glitch with a gradient fill', () => {
    const ass = captionsToAss(
      withText('G', { animation: 'glitch', fontSize: 80, fill: 'gradient', fillColor2: '#0000FF', fillAngle: 180 }),
      { width: 320, height: 180 },
    );
    const dialogue = lines(ass);
    /* 7 steps × 32 bands, one layer per event so libass does not merge them. */
    expect(dialogue).toHaveLength(GLITCH_STEPS.length * 32);
    expect(dialogue[0]!.startsWith('Dialogue: 0,')).toBe(true);
    expect(dialogue[31]!.startsWith('Dialogue: 31,')).toBe(true);
    expect(dialogue[32]!.startsWith('Dialogue: 0,')).toBe(true);
  });

  it('accepts every animation value on a caption and still emits a dialogue line', () => {
    for (const animation of TEXT_ANIMATIONS) {
      const ass = captionsToAss(withText('OK', { animation }, { start: 0, duration: 1 }), { width: 320, height: 180 });
      expect(lines(ass).length, animation).toBeGreaterThan(0);
    }
  });
});

describe('ASS curved text', () => {
  it('places each non-space character along the arc at its own angle', () => {
    const ass = captionsToAss(withText('ABC', { curve: 90, fontSize: 90, bold: true, outlineWidth: 0 }), {
      width: 320,
      height: 180,
    });
    const dialogue = lines(ass);
    expect(dialogue).toHaveLength(3);
    const positions = dialogue.map((line) => line.match(/\\an5\\pos\((\d+),(\d+)\)/)!.slice(1).map(Number));
    const rotations = dialogue.map((line) => Number(line.match(/\\frz(-?[\d.]+)/)?.[1] ?? 0));
    /* Positive curve arches up: the middle letter sits higher (smaller y) than the ends. */
    expect(positions[1]![1]).toBeLessThan(positions[0]![1]!);
    expect(positions[1]![1]).toBeLessThan(positions[2]![1]!);
    expect(positions[0]![1]).toBeCloseTo(positions[2]![1]!, 0);
    expect(rotations[0]!).toBeLessThan(0);
    expect(rotations[2]!).toBeGreaterThan(0);
    expect(rotations[1]!).toBeCloseTo(0, 5);
    expect(positions[0]![0]).toBeLessThan(positions[1]![0]!);
    expect(positions[1]![0]).toBeLessThan(positions[2]![0]!);
  });

  it('skips spaces and mirrors the arc for a negative curve', () => {
    const ass = captionsToAss(withText('A B C', { curve: -80, fontSize: 80, outlineWidth: 0 }), {
      width: 320,
      height: 180,
    });
    const dialogue = lines(ass);
    expect(dialogue).toHaveLength(3);
    const ys = dialogue.map((line) => Number(line.match(/\\an5\\pos\(\d+,(\d+)\)/)![1]));
    /* A smile dips in the middle: the ends sit higher (smaller y) than the centre letter. */
    expect(ys[0]!).toBeLessThan(ys[1]!);
    expect(ys[2]!).toBeLessThan(ys[1]!);
    expect(ys[0]!).toBe(ys[2]!);
  });

  it('lerps the gradient colour from one character to the next', () => {
    const ass = captionsToAss(
      withText('WWWWW', {
        curve: 90,
        fontSize: 90,
        outlineWidth: 0,
        color: '#FF0000',
        fill: 'gradient',
        fillColor2: '#0000FF',
        fillAngle: 180,
      }),
      { width: 320, height: 180 },
    );
    const dialogue = lines(ass);
    expect(dialogue).toHaveLength(5);
    const colours = dialogue.map((line) => line.match(/\\c(&H[0-9A-F]{8})&/)![1]);
    expect(colours[0]).not.toBe(colours[2]);
    expect(colours[0]).toBe(colours[4]);
    /* `&H00BBGGRR`: lower ends head toward the end colour, so they keep less red than the middle. */
    const red = (colour: string) => parseInt(colour.slice(8, 10), 16);
    expect(red(colours[2]!)).toBeGreaterThan(red(colours[0]!));
  });

  it('keeps per-character runs and token reveal timing on curved characters', () => {
    const ass = captionsToAss(
      withText('AB', {
        curve: 60,
        fontSize: 80,
        outlineWidth: 0,
        animation: 'typewriter',
        reveal: 'letters',
        revealInterval: 0.4,
        runs: [{ start: 1, end: 2, color: '#00FF00' }],
      }),
      { width: 320, height: 180 },
    );
    const dialogue = lines(ass);
    expect(dialogue).toHaveLength(2);
    expect(dialogue[0]).toContain('\\t(0,10,\\alpha&H00&)');
    expect(dialogue[1]).toContain('\\t(400,410,\\alpha&H00&)');
    expect(dialogue[1]).toContain(`\\c${assColor('#00FF00')}&`);
  });

  it('curves captions without curve and honours the 0 default', () => {
    const ass = captionsToAss(withText('ABC', { curve: 0, fontSize: 80 }), { width: 320, height: 180 });
    expect(lines(ass)).toHaveLength(1);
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

function counts(pixels: Buffer): { red: number; green: number; white: number } {
  let red = 0;
  let green = 0;
  let white = 0;
  for (let i = 0; i + 2 < pixels.length; i += 3) {
    const r = pixels[i]!;
    const g = pixels[i + 1]!;
    const b = pixels[i + 2]!;
    if (r > 150 && g < 100 && b < 100) red += 1;
    if (g > 150 && r < 110 && b < 110) green += 1;
    if (r > 200 && g > 200 && b > 200) white += 1;
  }
  return { red, green, white };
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

function topWhiteRow(pixels: Buffer, width: number, height: number, x0: number, x1: number): { top: number; count: number } {
  let top = height;
  let count = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const i = (y * width + x) * 3;
      if (pixels[i]! > 180 && pixels[i + 1]! > 180 && pixels[i + 2]! > 180) {
        if (y < top) top = y;
        count += 1;
      }
    }
  }
  return { top, count };
}

let paths: FfmpegPaths;
let dir: string;

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-text-a14-'));
});

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('real ffmpeg A14 text animations', () => {
  it('types letters one interval after another', async () => {
    const base = placed('ABC', {
      fontSize: 90,
      bold: true,
      outlineWidth: 0,
      color: '#FFFFFF',
      animation: 'typewriter',
      reveal: 'letters',
      revealInterval: 0.35,
    });
    const early = await exportStill(base, { projectDir: dir, at: 0.1, outPath: join(dir, 'typewriter-early.png') });
    const late = await exportStill(base, { projectDir: dir, at: 0.85, outPath: join(dir, 'typewriter-late.png') });
    const earlyCount = counts(await rgb(paths.ffmpeg, early.outPath)).white;
    const lateCount = counts(await rgb(paths.ffmpeg, late.outPath)).white;
    expect(earlyCount).toBeGreaterThan(80);
    expect(lateCount).toBeGreaterThan(earlyCount * 2);
  }, 60_000);

  it('switches karaoke words to the highlight colour as their turn comes', async () => {
    const base = placed('ONE TWO', {
      fontSize: 80,
      bold: true,
      outlineWidth: 0,
      color: '#FFFFFF',
      animation: 'karaoke',
      reveal: 'words',
      revealInterval: 0.4,
      highlightColor: '#00FF00',
    });
    const early = await exportStill(base, { projectDir: dir, at: 0.12, outPath: join(dir, 'karaoke-early.png') });
    const late = await exportStill(base, { projectDir: dir, at: 0.85, outPath: join(dir, 'karaoke-late.png') });
    const earlyPixels = counts(await rgb(paths.ffmpeg, early.outPath));
    const latePixels = counts(await rgb(paths.ffmpeg, late.outPath));
    /* Early: the first word is green and the second is still white. */
    expect(earlyPixels.green).toBeGreaterThan(100);
    expect(earlyPixels.white).toBeGreaterThan(100);
    /* Late: both words have taken the highlight. */
    expect(latePixels.green).toBeGreaterThan(earlyPixels.green * 1.5);
    expect(latePixels.white).toBeLessThan(earlyPixels.white / 2 + 30);
  }, 60_000);

  it('arches curved text so the middle sits higher than the ends', async () => {
    const centred = (curve: number) =>
      withText('WWWWWW', { fontSize: 80, bold: true, outlineWidth: 0, color: '#FFFFFF', curve, x: 0.5, y: 0.5 }, { start: 0, duration: 1 });
    const base = centred(80);
    const still = await exportStill(base, { projectDir: dir, at: 0.5, outPath: join(dir, 'curve.png') });
    const pixels = await rgb(paths.ffmpeg, still.outPath);
    const left = whiteCentroid(pixels, 320, 180, 20, 78);
    const middle = whiteCentroid(pixels, 320, 180, 110, 162);
    const right = whiteCentroid(pixels, 320, 180, 244, 302);
    expect(left.count).toBeGreaterThan(1000);
    expect(middle.count).toBeGreaterThan(1000);
    expect(right.count).toBeGreaterThan(1000);
    /* Positive curve is an arch: the middle glyphs sit noticeably higher (smaller y) than the ends. */
    expect(middle.cy).toBeLessThan(left.cy - 12);
    expect(middle.cy).toBeLessThan(right.cy - 12);

    const flat = centred(0);
    const flatStill = await exportStill(flat, { projectDir: dir, at: 0.5, outPath: join(dir, 'straight.png') });
    const flatPixels = await rgb(paths.ffmpeg, flatStill.outPath);
    const flatLeft = whiteCentroid(flatPixels, 320, 180, 20, 78);
    const flatMiddle = whiteCentroid(flatPixels, 320, 180, 110, 162);
    expect(Math.abs(flatMiddle.cy - flatLeft.cy)).toBeLessThanOrEqual(4);
  }, 60_000);

  it('reveals a wipes text from the left and a glitch settles by the end', async () => {
    const wipe = placed('WIPE', { fontSize: 80, bold: true, outlineWidth: 0, color: '#FFFFFF', animation: 'wipe' });
    const early = await exportStill(wipe, { projectDir: dir, at: 0.3, outPath: join(dir, 'wipe-early.png') });
    const late = await exportStill(wipe, { projectDir: dir, at: 0.55, outPath: join(dir, 'wipe-late.png') });
    const earlyPixels = await rgb(paths.ffmpeg, early.outPath);
    const latePixels = await rgb(paths.ffmpeg, late.outPath);
    /* The right-hand half of the word is clipped away early and fully drawn once the wipe finishes. */
    const earlyRight = topWhiteRow(earlyPixels, 320, 180, 140, 240).count;
    const lateRight = topWhiteRow(latePixels, 320, 180, 140, 240).count;
    const earlyLeft = topWhiteRow(earlyPixels, 320, 180, 0, 120).count;
    expect(earlyLeft).toBeGreaterThan(40);
    expect(lateRight).toBeGreaterThan(Math.max(40, earlyRight * 2));

    const glitch = placed('GL', { fontSize: 80, bold: true, outlineWidth: 0, color: '#FFFFFF', animation: 'glitch' });
    const settled = await exportStill(glitch, { projectDir: dir, at: 0.7, outPath: join(dir, 'glitch.png') });
    expect(counts(await rgb(paths.ffmpeg, settled.outPath)).white).toBeGreaterThan(200);
  }, 60_000);

  it('renders a curved gradient with different hues in the middle and at the ends', async () => {
    const base = withText(
      'MMMM',
      {
        fontSize: 110,
        bold: true,
        outlineWidth: 0,
        color: '#FF0000',
        fill: 'gradient',
        fillColor2: '#0000FF',
        fillAngle: 90,
        curve: 70,
        x: 0.5,
        y: 0.52,
      },
      { start: 0, duration: 1 },
    );
    const still = await exportStill(base, { projectDir: dir, at: 0.5, outPath: join(dir, 'curve-gradient.png') });
    const pixels = await rgb(paths.ffmpeg, still.outPath);
    let earlyRed = 0;
    let lateBlue = 0;
    for (let i = 0; i + 2 < pixels.length; i += 3) {
      const r = pixels[i]!;
      const g = pixels[i + 1]!;
      const b = pixels[i + 2]!;
      if (r > 150 && g < 90 && b < 90) earlyRed += 1;
      if (b > 150 && g < 90 && r < 90) lateBlue += 1;
    }
    /* fillAngle 90 runs left to right, so the arc shows red on one side and blue on the other. */
    expect(earlyRed).toBeGreaterThan(80);
    expect(lateBlue).toBeGreaterThan(80);
  }, 60_000);
});

describe('A14 caption documents still parse', () => {
  it('keeps a curved karaoke project valid through parseProject', () => {
    const project = parseProject({
      schemaVersion: 3,
      id: 'prj_a14',
      name: 'A14',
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
          clips: [{ id: 'clp_1', start: 0, duration: 1, text: { value: 'Hi', animation: 'karaoke', reveal: 'words', curve: 40 } }],
        },
      ],
    });
    expect(project.tracks[0]!.clips[0]!.text!.curve).toBe(40);
  });
});
