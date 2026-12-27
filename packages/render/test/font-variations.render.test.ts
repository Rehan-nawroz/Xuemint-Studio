import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { exportStill, probeMedia, renderProject, resolveFfmpeg, type FfmpegPaths } from '../src/index.js';
import { variableFont } from './variable-font.js';

function run(bin: string, args: string[]): Promise<{ stdout: Buffer; stderr: Buffer }> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 32 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve({ stdout, stderr });
    });
  });
}

async function brightPixels(file: string): Promise<number> {
  const { stdout } = await run('ffmpeg', ['-i', file, '-frames:v', '1', '-vf', 'format=rgb24', '-f', 'rawvideo', 'pipe:1']);
  let bright = 0;
  for (let i = 0; i + 2 < stdout.length; i += 3) {
    if (stdout[i]! > 200 && stdout[i + 1]! > 200 && stdout[i + 2]! > 200) bright += 1;
  }
  return bright;
}

function variableProject(weight: number): Project {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_abc12345',
    name: 'Variable',
    width: 320,
    height: 180,
    fps: 10,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    fonts: [
      {
        id: 'fnt_var',
        family: 'TestVar',
        path: 'fonts/fnt_var.ttf',
        sha256: 'a'.repeat(64),
        axes: [{ tag: 'wght', min: 100, default: 400, max: 900, name: 'Weight' }],
      },
    ],
    tracks: [
      {
        id: 'trk_c1',
        kind: 'caption',
        caption: { fontFamily: 'TestVar', fontSize: 120, color: '#FFFFFF', outlineWidth: 0, position: 'center' },
        clips: [{ id: 'clp_cap', start: 0, duration: 1, text: { value: 'A', fontSize: 120, fontVariations: [{ axis: 'wght', value: weight }] } }],
      },
    ],
  });
}

let paths: FfmpegPaths;
let dir: string;

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-a32-font-'));
  await mkdir(join(dir, 'fonts'), { recursive: true });
  await writeFile(join(dir, 'fonts', 'fnt_var.ttf'), variableFont());
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('variable-font rendering (A32)', () => {
  it('renders a heavier instance wider than a lighter one and cleans up the instance directory', async () => {
    const light = join(dir, 'light.png');
    const heavy = join(dir, 'heavy.png');
    await exportStill(variableProject(100), { projectDir: dir, outPath: light, at: 0.1, ffmpegPath: paths.ffmpeg });
    await exportStill(variableProject(900), { projectDir: dir, outPath: heavy, at: 0.1, ffmpegPath: paths.ffmpeg });
    const lightPixels = await brightPixels(light);
    const heavyPixels = await brightPixels(heavy);
    expect(lightPixels).toBeGreaterThan(3000);
    expect(heavyPixels).toBeGreaterThan(lightPixels + 1000);
    await expect(stat(join(dir, '.xuemint', 'fonts'))).rejects.toThrow();
  });

  it('renders a film whose captions use a variable-font instance', async () => {
    const outPath = join(dir, 'film.mp4');
    const result = await renderProject(variableProject(900), { projectDir: dir, outPath, ffmpegPath: paths.ffmpeg, encoder: 'libx264' });
    expect(result.frames).toBe(10);
    const info = await probeMedia(outPath, paths.ffprobe);
    expect(info.width).toBe(320);
    expect(info.height).toBe(180);
    await expect(stat(join(dir, '.xuemint', 'fonts'))).rejects.toThrow();
  });
});
