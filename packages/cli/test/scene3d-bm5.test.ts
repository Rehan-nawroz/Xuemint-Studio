import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/run.js';

type Lines = { out: string[]; err: string[] };

let root: string;
let dir: string;
let fixture: string;

function makeIo(lines: Lines, env: Record<string, string | undefined> = {}): Parameters<typeof run>[1] {
  return { out: (line) => lines.out.push(line), err: (line) => lines.err.push(line), cwd: root, env };
}

async function cli(argv: string[]): Promise<{ code: number; out: string[]; err: string[] }> {
  const lines: Lines = { out: [], err: [] };
  const code = await run(argv, makeIo(lines));
  return { code, ...lines };
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint cli bm5 '));
  dir = join(root, 'film');
  fixture = join(root, 'card.png');
  await new Promise<void>((resolve, reject) => {
    execFile(
      'ffmpeg',
      ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=white:s=64x36', '-frames:v', '1', fixture],
      (error) => (error ? reject(error) : resolve()),
    );
  });
  expect((await cli(['new', dir, '--size', '64x36', '--fps', '10'])).code).toBe(0);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('BM5 CLI: camera renderer, shadow lights and path-traced stills', () => {
  it('sets the camera renderer and path samples and shows them', async () => {
    const set = await cli(['camera', dir, '--enabled', '--renderer', 'pathtrace', '--path-samples', '4', '--rotate-y', '20']);
    expect(set.code).toBe(0);
    const show = await cli(['camera', dir, 'show']);
    expect(show.code).toBe(0);
    expect(show.out.join('\n')).toContain('renderer pathtrace samples 4');
    const bad = await cli(['camera', dir, '--renderer', 'raytrace']);
    expect(bad.code).toBe(2);
  });

  it('adds a shadow-casting light and turns shadows off again', async () => {
    const add = await cli(['camera', dir, 'light', 'add', '--x', '0.5', '--y', '0.5', '--z', '1', '--shadows', '--id', 'lit_key']);
    expect(add.code).toBe(0);
    const show = await cli(['camera', dir, 'show']);
    expect(show.out.join('\n')).toContain('light lit_key:');
    expect(show.out.join('\n')).toContain('shadows');
    const off = await cli(['camera', dir, 'light', 'update', 'lit_key', '--no-shadows']);
    expect(off.code).toBe(0);
    const after = await cli(['camera', dir, 'show']);
    expect(after.out.join('\n')).not.toContain('shadows');
  });

  it('renders a path-traced still with --pathtrace', async () => {
    expect((await cli(['add', dir, '--asset', fixture, '--at', '0', '--duration', '2'])).code).toBe(0);
    expect((await cli(['camera', dir, '--enabled', '--rotate-y', '20', '--renderer', 'pathtrace', '--path-samples', '2'])).code).toBe(0);
    expect((await cli(['camera', dir, 'light', 'add', '--x', '0.5', '--y', '0.5', '--z', '1', '--shadows'])).code).toBe(0);
    const out = join(root, 'trace.png');
    const still = await cli(['still', dir, '--at', '0', '-o', out, '--pathtrace', '--samples', '2']);
    expect(still.code).toBe(0);
    const png = await readFile(out);
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(png.length).toBeGreaterThan(100);
  });
});
