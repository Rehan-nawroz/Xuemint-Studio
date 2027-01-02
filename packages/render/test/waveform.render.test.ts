import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { exportStill, renderProject, resolveFfmpeg, type FfmpegPaths } from '../src/index.js';

function run(bin: string, args: string[]): Promise<{ stdout: Buffer; stderr: Buffer }> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 32 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve({ stdout, stderr });
    });
  });
}

const W = 320;
const H = 180;

async function stillFrame(file: string): Promise<Buffer> {
  const { stdout } = await run('ffmpeg', ['-i', file, '-frames:v', '1', '-vf', 'format=rgb24', '-f', 'rawvideo', 'pipe:1']);
  expect(stdout.length).toBe(W * H * 3);
  return stdout;
}

async function frameAt(file: string, at: number): Promise<Buffer> {
  const { stdout } = await run('ffmpeg', ['-ss', String(at), '-i', file, '-frames:v', '1', '-vf', 'format=rgb24', '-f', 'rawvideo', 'pipe:1']);
  expect(stdout.length).toBe(W * H * 3);
  return stdout;
}

function rgb(buf: Buffer, x: number, y: number): [number, number, number] {
  const i = (y * W + x) * 3;
  return [buf[i]!, buf[i + 1]!, buf[i + 2]!];
}

function litCount(buf: Buffer, test: (r: number, g: number, b: number) => boolean): number {
  let count = 0;
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const [r, g, b] = rgb(buf, x, y);
      if (test(r, g, b)) count += 1;
    }
  }
  return count;
}

let paths: FfmpegPaths;
let dir: string;

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint waveform render '));
  const assets = join(dir, 'assets');
  await mkdir(assets, { recursive: true });
  await run(paths.ffmpeg, [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:duration=1',
    join(assets, 'tone.wav'),
  ]);
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const audioAsset = { id: 'ast_a', kind: 'audio' as const, path: 'assets/tone.wav', duration: 1, width: null, height: null, hasAudio: true };

function waveformProject(layer: Record<string, unknown> = {}): Project {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_waveform2',
    name: 'Waveform render',
    width: W,
    height: H,
    fps: 10,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [audioAsset],
    audio: [{ assetId: 'ast_a', energy: { start: 0, hop: 1, values: [0, 1] } }],
    tracks: [
      { id: 'trk_a', kind: 'audio', clips: [{ id: 'clp_audio', assetId: 'ast_a', start: 0, duration: 1 }] },
      {
        id: 'trk_v',
        kind: 'video',
        clips: [
          {
            id: 'clp_w',
            assetId: null,
            start: 0,
            duration: 1,
            waveform: {
              sourceClipId: 'clp_audio',
              style: 'bars',
              bars: 12,
              gap: 0.2,
              height: 0.6,
              minHeight: 0.1,
              variation: 0,
              pulse: 0,
              color: '#FFFFFF',
              color2: '#FFFFFF',
              ...layer,
            },
          },
        ],
      },
    ],
  });
}

const bright = (r: number, g: number, b: number): boolean => r > 140 && g > 140 && b > 140;

describe('waveform render', () => {
  it('draws a waveform over the background and follows the stored energy', async () => {
    const low = join(dir, 'low.png');
    const high = join(dir, 'high.png');
    const project = waveformProject();
    await exportStill(project, { projectDir: dir, outPath: low, at: 0.05, ffmpegPath: paths.ffmpeg });
    await exportStill(project, { projectDir: dir, outPath: high, at: 0.8, ffmpegPath: paths.ffmpeg });
    const lowFrame = await stillFrame(low);
    const highFrame = await stillFrame(high);
    expect(rgb(highFrame, 2, 2)[0]).toBeLessThan(8);
    const lowLit = litCount(lowFrame, bright);
    const highLit = litCount(highFrame, bright);
    expect(lowLit).toBeGreaterThan(20);
    expect(highLit).toBeGreaterThan(lowLit * 2);
    expect(highLit).toBeLessThan(W * H * 0.5);
  });

  it('renders a waveform clip through the full movie pipeline', async () => {
    const out = join(dir, 'waveform.mp4');
    const project = waveformProject({ style: 'bars', color: '#00FF00', color2: '#00FF00' });
    await renderProject(project, { projectDir: dir, outPath: out, ffmpegPath: paths.ffmpeg, encoder: 'libx264' });
    const low = await frameAt(out, 0.05);
    const high = await frameAt(out, 0.8);
    const green = (r: number, g: number, b: number): boolean => g > 120 && r < 100 && b < 100;
    expect(litCount(high, green)).toBeGreaterThan(litCount(low, green));
    expect(litCount(high, green)).toBeGreaterThan(20);
  });

  it('leaves the centre clear when centerGap is set', async () => {
    const out = join(dir, 'gap.png');
    const project = waveformProject({ centerGap: 0.5, height: 0.8 });
    await exportStill(project, { projectDir: dir, outPath: out, at: 0.8, ffmpegPath: paths.ffmpeg });
    const frame = await stillFrame(out);
    let centre = 0;
    let outer = 0;
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        const [r, g, b] = rgb(frame, x, y);
        if (!(r > 140 && g > 140 && b > 140)) continue;
        if (x >= W * 0.4 && x < W * 0.6) centre += 1;
        else outer += 1;
      }
    }
    expect(outer).toBeGreaterThan(20);
    expect(centre).toBe(0);
  });
});
