import { execFile } from 'node:child_process';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/run.js';

type Lines = { out: string[]; err: string[] };

let root: string;
let dir: string;
let fixture: string;
let previousEncoder: string | undefined;

function makeIo(lines: Lines, env: Record<string, string | undefined> = {}): Parameters<typeof run>[1] {
  return { out: (line) => lines.out.push(line), err: (line) => lines.err.push(line), cwd: root, env };
}

async function cli(argv: string[]): Promise<{ code: number; out: string[]; err: string[] }> {
  const lines: Lines = { out: [], err: [] };
  const code = await run(argv, makeIo(lines));
  return { code, ...lines };
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint cli gpu '));
  dir = join(root, 'film');
  fixture = join(root, 'card.png');
  await new Promise<void>((resolve, reject) => {
    execFile(
      'ffmpeg',
      ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=64x36', '-frames:v', '1', fixture],
      (error) => (error ? reject(error) : resolve()),
    );
  });
  previousEncoder = process.env.XUEMINT_ENCODER;
  process.env.XUEMINT_ENCODER = 'libx264';
  expect((await cli(['new', dir, '--size', '64x36', '--fps', '10'])).code).toBe(0);
});

afterEach(async () => {
  if (previousEncoder === undefined) delete process.env.XUEMINT_ENCODER;
  else process.env.XUEMINT_ENCODER = previousEncoder;
  await rm(root, { recursive: true, force: true });
});

describe('BM6 CLI: render --gpu', () => {
  it('renders a flat image layer through the GPU compositing layer', async () => {
    expect((await cli(['add', dir, '--asset', fixture, '--at', '0', '--duration', '1'])).code).toBe(0);
    const out = join(root, 'gpu.mp4');
    const rendered = await cli(['render', dir, '-o', out, '--gpu']);
    expect(rendered.code).toBe(0);
    expect(rendered.out.join('\n')).toContain('Rendered 10 frames');
    expect((await stat(out)).size).toBeGreaterThan(500);
  }, 60_000);
});
