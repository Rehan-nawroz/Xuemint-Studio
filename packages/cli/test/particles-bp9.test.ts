import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/run.js';

type Lines = { out: string[]; err: string[] };

let root: string;
let dir: string;

function makeIo(lines: Lines, env: Record<string, string | undefined> = {}): Parameters<typeof run>[1] {
  return { out: (line) => lines.out.push(line), err: (line) => lines.err.push(line), cwd: root, env };
}

async function cli(argv: string[]): Promise<{ code: number; out: string[]; err: string[] }> {
  const lines: Lines = { out: [], err: [] };
  const code = await run(argv, makeIo(lines));
  return { code, ...lines };
}

type ProjectDoc = {
  tracks: Array<{ id: string; kind: string; clips: Array<{ id: string; particles: Record<string, unknown> | null }> }>;
};

async function readProject(): Promise<ProjectDoc> {
  return JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as ProjectDoc;
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint cli fx '));
  dir = join(root, 'film');
  expect((await cli(['new', dir, '--size', '64x36', '--fps', '10'])).code).toBe(0);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('CLI bokeh, light-leak and streak particle presets (BP9)', () => {
  it('adds and edits the three built-in light-effect presets', async () => {
    const bokeh = await cli(['particles', dir, 'add', '--preset', 'bokeh', '--at', '0', '--duration', '2', '--json']);
    expect(bokeh.code).toBe(0);
    let doc = await readProject();
    let clip = doc.tracks.find((track) => track.kind === 'video')!.clips[0]!;
    expect(clip.particles).toEqual({ preset: 'bokeh', seed: 1 });

    const leak = await cli(['particles', dir, 'set', clip.id, '--preset', 'light-leak', '--seed', '4', '--json']);
    expect(leak.code).toBe(0);
    doc = await readProject();
    clip = doc.tracks.find((track) => track.kind === 'video')!.clips[0]!;
    expect(clip.particles).toMatchObject({ preset: 'light-leak', seed: 4 });

    const streak = await cli([
      'particles',
      dir,
      'set',
      clip.id,
      '--preset',
      'streak',
      '--shape',
      'streak',
      '--blend',
      'add',
      '--size',
      '0.2',
      '--fade',
      'none',
      '--no-loop',
      '--json',
    ]);
    expect(streak.code).toBe(0);
    doc = await readProject();
    clip = doc.tracks.find((track) => track.kind === 'video')!.clips[0]!;
    expect(clip.particles).toMatchObject({ preset: 'streak', seed: 4, shape: 'streak', blend: 'add', size: 0.2, fade: 'none', loop: false });

    const shown = await cli(['particles', dir, 'show', clip.id]);
    expect(shown.code).toBe(0);
    expect(shown.out.join('\n')).toContain('"preset": "streak"');

    const bad = await cli(['particles', dir, 'add', '--preset', 'lens-flare']);
    expect(bad.code).toBe(2);
    expect(bad.err.join('\n')).toMatch(/dust, sparks, snow/);
  });
});
