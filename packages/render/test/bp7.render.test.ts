import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { autoFillCrop, parseProject, type Project } from '@xuemint/schema';
import { exportStill, resolveFfmpeg, type FfmpegPaths } from '../src/index.js';

function run(bin: string, args: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 32 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve(stdout);
    });
  });
}

let paths: FfmpegPaths;
let dir: string;

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-bp7-'));
  await mkdir(join(dir, 'assets'), { recursive: true });
  await run(paths.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=0x00ff00:s=36x64:d=0.1',
    '-vf', 'drawbox=x=0:y=0:w=iw:h=21:color=red:t=fill,drawbox=x=0:y=43:w=iw:h=21:color=blue:t=fill',
    '-frames:v', '1', join(dir, 'assets', 'portrait.png'),
  ]);
});

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

function project(clip: Record<string, unknown>): Project {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_bp7test',
    name: 'BP7',
    width: 64,
    height: 36,
    fps: 10,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [{ id: 'ast_portrait', kind: 'image', path: 'assets/portrait.png', duration: null, width: 36, height: 64 }],
    tracks: [{ id: 'trk_v', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_portrait', start: 0, duration: 0.5, in: 0, ...clip }] }],
  });
}

describe('BP7 crop and auto-fill', () => {
  it('auto-fills a portrait source to the landscape frame without letterboxing', async () => {
    const out = join(dir, 'autofill.png');
    const crop = autoFillCrop(36, 64, 64, 36);
    await exportStill(project({ crop }), { projectDir: dir, outPath: out, at: 0.1, ffmpegPath: paths.ffmpeg });
    const data = await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', out, '-vf', 'format=rgb24', '-frames:v', '1', '-f', 'rawvideo', 'pipe:1']);
    const at = (x: number, y: number) => {
      const i = (y * 64 + x) * 3;
      return [data[i]!, data[i + 1]!, data[i + 2]!] as const;
    };
    for (const [x, y] of [[2, 2], [61, 2], [2, 33], [61, 33], [32, 18]] as const) {
      const [r, g, b] = at(x, y);
      expect(r).toBeLessThan(60);
      expect(g).toBeGreaterThan(200);
      expect(b).toBeLessThan(60);
    }
  }, 60_000);
});
