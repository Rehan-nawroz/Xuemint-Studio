import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/run.js';
import { landmarkModel, redMatteModel } from './onnx-fixture.js';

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
  root = await mkdtemp(join(tmpdir(), 'xuemint cli bm8 '));
  dir = join(root, 'film');
  fixture = join(root, 'card.png');
  await new Promise<void>((resolve, reject) => {
    execFile(
      'ffmpeg',
      ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=64x36', '-frames:v', '1', fixture],
      (error) => (error ? reject(error) : resolve()),
    );
  });
  expect((await cli(['new', dir, '--size', '64x36', '--fps', '10'])).code).toBe(0);
  await mkdir(join(dir, '.xuemint', 'models'), { recursive: true });
  await writeFile(join(dir, '.xuemint', 'models', 'red.onnx'), redMatteModel());
  await writeFile(join(dir, '.xuemint', 'models', 'landmarks.onnx'), landmarkModel());
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('BM8 CLI: learned matte model and face landmarks', () => {
  it('isolates a subject with --model and reports the outline', async () => {
    expect((await cli(['add', dir, '--asset', fixture, '--at', '0', '--duration', '1'])).code).toBe(0);
    const project = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as { tracks: Array<{ clips: Array<{ id: string }> }> };
    const clipId = project.tracks[0]!.clips[0]!.id;
    const solved = await cli(['subject', dir, 'apply', clipId, '--model', '.xuemint/models/red.onnx', '--points', '8', '--no-store']);
    expect(solved.code).toBe(0);
    const subject = JSON.parse(solved.out.join('\n')) as { coverage: number; sampleCount: number; path: Array<{ points: unknown[] }> };
    expect(subject.sampleCount).toBe(1);
    expect(subject.coverage).toBeGreaterThan(0.5);
    expect(subject.path[0]!.points).toHaveLength(8);
  });

  it('detects face landmarks with tracking landmarks --model', async () => {
    expect((await cli(['add', dir, '--asset', fixture, '--at', '0', '--duration', '1'])).code).toBe(0);
    const project = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as { tracks: Array<{ clips: Array<{ id: string }> }> };
    const clipId = project.tracks[0]!.clips[0]!.id;
    const result = await cli(['tracking', dir, 'landmarks', clipId, '--model', '.xuemint/models/landmarks.onnx']);
    expect(result.code).toBe(0);
    const parsed = JSON.parse(result.out.join('\n')) as { count: number; points: Array<{ x: number; y: number }> };
    expect(parsed.count).toBe(2);
    expect(parsed.points[0]).toEqual({ x: 0.25, y: 0.5 });
    const out = join(root, 'landmarks.json');
    const written = await cli(['tracking', dir, 'landmarks', clipId, '--model', '.xuemint/models/landmarks.onnx', '--out', out]);
    expect(written.code).toBe(0);
    expect(JSON.parse(await readFile(out, 'utf8'))).toMatchObject({ count: 2 });
  });
});
