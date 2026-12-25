import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mixHex, parseProject, type ClipText, type Project } from '@xuemint/schema';
import { assColor, captionsToAss, compile, exportStill, resolveFfmpeg, type FfmpegPaths } from '../src/index.js';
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

describe('ASS inline runs, reveal and gradient', () => {
  it('wraps styled chunks in tags and resets them on the next chunk', () => {
    const ass = captionsToAss(
      withText('Hello world', { runs: [{ start: 0, end: 5, bold: true, color: '#FF0000' }] }),
      { width: 320, height: 180 },
    );
    const dialogue = lines(ass)[0]!;
    expect(dialogue).toContain('{\\b1\\c&H000000FF&}Hello{\\b0\\c&H00FFFFFF&} world');
    expect(lines(ass)).toHaveLength(1);
  });

  it('emits font, size and weight tags for a run against a plain line', () => {
    const ass = captionsToAss(
      withText('ab cd', { runs: [{ start: 3, end: 5, fontFamily: 'Georgia', fontSize: 72, italic: true, underline: true }] }),
      { width: 320, height: 180 },
    );
    expect(lines(ass)[0]!).toContain('{\\i1\\u1\\fnGeorgia\\fs72}cd');
  });

  it('starts each word transparent and animates it to the base alpha', () => {
    const ass = captionsToAss(withText('One two', { reveal: 'words', revealInterval: 0.2 }, { opacity: 0.5 }), {
      width: 320,
      height: 180,
    });
    const dialogue = lines(ass)[0]!;
    expect(dialogue).toContain('{\\alpha&H80&}{\\alpha&HFF&\\t(0,100,\\alpha&H80&)}One ');
    expect(dialogue).toContain('{\\alpha&HFF&\\t(200,300,\\alpha&H80&)}two');
  });

  it('steps letters one interval apart and keeps spaces with the letter before', () => {
    const ass = captionsToAss(withText('Ab', { reveal: 'letters', revealInterval: 0.5 }), { width: 320, height: 180 });
    const dialogue = lines(ass)[0]!;
    expect(dialogue).toContain('\\t(0,100,\\alpha&H00&)}A');
    expect(dialogue).toContain('\\t(500,600,\\alpha&H00&)}b');
  });

  it('draws a gradient as clipped colour bands across a static text box', () => {
    const ass = captionsToAss(
      withText('Grad', { fontSize: 96, color: '#FF0000', fill: 'gradient', fillColor2: '#0000FF', fillAngle: 180 }),
      { width: 320, height: 180 },
    );
    const dialogue = lines(ass);
    expect(dialogue).toHaveLength(32);
    const first = assColor(mixHex('#FF0000', '#0000FF', 0.5 / 32));
    const last = assColor(mixHex('#FF0000', '#0000FF', 31.5 / 32));
    expect(dialogue[0]).toContain('\\clip(1,m ');
    expect(dialogue[0]).toContain(`\\c${first}&`);
    expect(dialogue.at(-1)).toContain(`\\c${last}&`);
    expect(first).not.toBe(last);
  });

  it('keeps the plain dialogue line byte-for-byte unchanged', () => {
    const ass = captionsToAss(withText('Plain'), { width: 320, height: 180 });
    expect(lines(ass)).toEqual(['Dialogue: 0,0:00:00.00,0:00:01.00,T0,,0,0,0,,Plain']);
  });
});

describe('subtitles fontsdir', () => {
  it('points libass at the project fonts folder only when a font is bundled', () => {
    const plain = compile(makeProject({ tracks: [caption('Hi', 0, 1)] }), { projectDir: '/tmp/film' });
    expect(plain.filterComplex).not.toContain('fontsdir');
    const doc = parseProject({
      ...withText('Hi'),
      fonts: [{ id: 'fnt_1', family: 'Zmpct', path: 'fonts/fnt_1.ttf', sha256: 'a'.repeat(64) }],
    });
    const withFont = compile(doc, { projectDir: '/tmp/film' });
    expect(withFont.filterComplex).toContain("fontsdir='/tmp/film/fonts'");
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
  const { stdout } = await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', file, '-vf', 'format=rgb24', '-frames:v', '1', '-f', 'rawvideo', 'pipe:1']);
  return stdout;
}

function coloured(pixels: Buffer, width: number): { red: number; green: number; white: number } {
  let red = 0;
  let green = 0;
  let white = 0;
  for (let i = 0; i + 2 < pixels.length; i += 3) {
    const r = pixels[i]!;
    const g = pixels[i + 1]!;
    const b = pixels[i + 2]!;
    if (r > 150 && g < 90 && b < 90) red += 1;
    if (g > 150 && r < 90 && b < 90) green += 1;
    if (r > 200 && g > 200 && b > 200) white += 1;
    void width;
  }
  return { red, green, white };
}

let paths: FfmpegPaths;
let dir: string;

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-text-fx-'));
});

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('real ffmpeg text effects', () => {
  it('renders a gradient from one colour at the top to the other at the bottom', async () => {
    const still = await exportStill(
      withText('GRAD', { fontSize: 120, bold: true, outlineWidth: 0, color: '#FF0000', fill: 'gradient', fillColor2: '#00FF00', fillAngle: 180 }, { start: 0, duration: 1 }),
      { projectDir: dir, at: 0.5, outPath: join(dir, 'gradient.png') },
    );
    const pixels = await rgb(paths.ffmpeg, still.outPath);
    const width = 320;
    let topRed = 0;
    let bottomGreen = 0;
    for (let y = 0; y < 180; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 3;
        const r = pixels[i]!;
        const g = pixels[i + 1]!;
        const b = pixels[i + 2]!;
        if (y < 90 && r > 150 && g < 100 && b < 100) topRed += 1;
        if (y >= 90 && g > 150 && r < 100 && b < 100) bottomGreen += 1;
      }
    }
    expect(topRed).toBeGreaterThan(200);
    expect(bottomGreen).toBeGreaterThan(200);
  }, 60_000);

  it('shows the first word of a word reveal before the later ones', async () => {
    const base = withText('ONE TWO', { fontSize: 90, bold: true, outlineWidth: 0, color: '#FFFFFF', reveal: 'words', revealInterval: 0.35 }, { start: 0, duration: 1 });
    base.tracks[0]!.clips[0]!.align = 'left';
    base.tracks[0]!.clips[0]!.x = 0.05;
    base.tracks[0]!.clips[0]!.y = 0.5;
    const early = await exportStill(base, { projectDir: dir, at: 0.15, outPath: join(dir, 'reveal-early.png') });
    const late = await exportStill(base, { projectDir: dir, at: 0.8, outPath: join(dir, 'reveal-late.png') });
    const earlyPixels = coloured(await rgb(paths.ffmpeg, early.outPath), 320);
    const latePixels = coloured(await rgb(paths.ffmpeg, late.outPath), 320);
    expect(earlyPixels.white).toBeGreaterThan(100);
    expect(latePixels.white).toBeGreaterThan(earlyPixels.white * 1.5);
  }, 60_000);

  it('colours one inline run red while the rest stays white', async () => {
    const still = await exportStill(
      withText('AA BB', { fontSize: 90, bold: true, outlineWidth: 0, color: '#FFFFFF', runs: [{ start: 0, end: 2, color: '#FF0000' }] }, { start: 0, duration: 1 }),
      { projectDir: dir, at: 0.5, outPath: join(dir, 'runs.png') },
    );
    const pixels = coloured(await rgb(paths.ffmpeg, still.outPath), 320);
    expect(pixels.red).toBeGreaterThan(200);
    expect(pixels.white).toBeGreaterThan(200);
  }, 60_000);

  it('paints a text box in its box colour, not the outline colour', async () => {
    // libass BorderStyle 3 fills the box with OutlineColour; the style must carry boxColor there.
    const box = withText(
      'BOX',
      {
        fontSize: 80, bold: true, outlineWidth: 0, outlineColor: '#0000FF', shadow: 0,
        color: '#FFFFFF', box: true, boxColor: '#FF0000', boxPadding: 24,
      },
      { start: 0, duration: 1 },
    );
    const still = await exportStill(box, { projectDir: dir, at: 0.5, outPath: join(dir, 'box.png') });
    const pixels = await rgb(paths.ffmpeg, still.outPath);
    const counts = coloured(pixels, 320);
    let blue = 0;
    for (let i = 0; i + 2 < pixels.length; i += 3) {
      if (pixels[i + 2]! > 150 && pixels[i]! < 90 && pixels[i + 1]! < 90) blue += 1;
    }
    expect(counts.red).toBeGreaterThan(2000);
    expect(counts.white).toBeGreaterThan(200);
    expect(blue).toBe(0);
  }, 60_000);
});
