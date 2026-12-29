import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, serializeProject, type Project } from '@xuemint/schema';
import { bundleFromDir, bundlePath, contentTypeFor, renderBundle, resolveFfmpeg, writeBundle } from '../src/index.js';

const W = 64;
const H = 36;

function run(bin: string, args: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 32 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve(stdout);
    });
  });
}

let dir: string;
let ffmpeg: string;
let previousEncoder: string | undefined;

function project(): Project {
  return parseProject({
    schemaVersion: 4,
    revision: 0,
    updatedAt: new Date(0).toISOString(),
    id: 'prj_bundle',
    name: 'Bundle',
    width: W,
    height: H,
    fps: 10,
    background: '#000000',
    assets: [{ id: 'ast_red', kind: 'image', path: 'assets/red.png', duration: 2, width: W, height: H }],
    tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_red', assetId: 'ast_red', start: 0, duration: 1, in: 0 }] }],
  });
}

beforeAll(async () => {
  const paths = await resolveFfmpeg();
  ffmpeg = paths.ffmpeg;
  dir = await mkdtemp(join(tmpdir(), 'xuemint bundle '));
  await mkdir(join(dir, 'assets'), { recursive: true });
  await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=red:s=${W}x${H}`, '-frames:v', '1', join(dir, 'assets', 'red.png')]);
  await writeFile(join(dir, 'project.json'), serializeProject(project()), 'utf8');
  previousEncoder = process.env.XUEMINT_ENCODER;
  process.env.XUEMINT_ENCODER = 'libx264';
});

afterAll(async () => {
  if (previousEncoder === undefined) delete process.env.XUEMINT_ENCODER;
  else process.env.XUEMINT_ENCODER = previousEncoder;
  await rm(dir, { recursive: true, force: true });
});

describe('BM13 project bundle for cloud render', () => {
  it('packs a project directory into a bundle and writes it back byte for byte', async () => {
    const bundle = await bundleFromDir(dir);
    expect(bundle.project.id).toBe('prj_bundle');
    expect(Object.keys(bundle.files)).toEqual(['assets/red.png']);
    const target = join(dir, 'copy');
    const written = await writeBundle(target, bundle);
    expect(written.id).toBe('prj_bundle');
    const original = await readFile(join(dir, 'assets', 'red.png'));
    const copied = await readFile(join(target, 'assets', 'red.png'));
    expect(copied.equals(original)).toBe(true);
    expect(JSON.parse(await readFile(join(target, 'project.json'), 'utf8'))).toMatchObject({ id: 'prj_bundle' });
  });

  it('refuses a bundle file that escapes the project directory', async () => {
    const bundle = await bundleFromDir(dir);
    await expect(writeBundle(join(dir, 'escape'), { ...bundle, files: { '../outside.txt': 'aGk=' } })).rejects.toThrow(/inside the project/);
  });

  it('renders a bundle in a scratch directory and returns the output bytes', async () => {
    const bundle = await bundleFromDir(dir);
    const rendered = await renderBundle(bundle, { format: 'h264', ffmpegPath: ffmpeg });
    expect(rendered.outName).toBe('film.mp4');
    expect(rendered.result.frames).toBe(10);
    expect(rendered.files).toHaveLength(1);
    const bytes = rendered.files[0]!.bytes;
    expect(bytes.length).toBeGreaterThan(1000);
    expect(Buffer.from(bytes.subarray(4, 8)).toString('latin1')).toBe('ftyp');
  });

  it('maps output extensions to content types and bundle paths', () => {
    expect(contentTypeFor('film.mp4')).toBe('video/mp4');
    expect(contentTypeFor('film.m3u8')).toBe('application/vnd.apple.mpegurl');
    expect(contentTypeFor('film-seg000.ts')).toBe('video/mp2t');
    expect(contentTypeFor('film.bin')).toBe('application/octet-stream');
    expect(bundlePath(dir, 'assets/red.png')).toBe('assets/red.png');
  });
});
