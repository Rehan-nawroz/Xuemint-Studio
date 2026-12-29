import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/run.js';
import { faceDetectorModel, faceMeshModel, samDecoderModel, samEncoderModel } from './rank8-fixtures.js';

type Lines = { out: string[]; err: string[] };

let root: string;
let dir: string;
let fixture: string;

function makeIo(lines: Lines): Parameters<typeof run>[1] {
  return { out: (line) => lines.out.push(line), err: (line) => lines.err.push(line), cwd: root, env: {} };
}

async function cli(argv: string[]): Promise<{ code: number; out: string[]; err: string[] }> {
  const lines: Lines = { out: [], err: [] };
  const code = await run(argv, makeIo(lines));
  return { code, ...lines };
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint cli rank8 '));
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
  await writeFile(join(dir, '.xuemint', 'models', 'sam-enc.onnx'), samEncoderModel());
  await writeFile(join(dir, '.xuemint', 'models', 'sam-dec.onnx'), samDecoderModel(160, 90));
  await writeFile(join(dir, '.xuemint', 'models', 'face-det.onnx'), faceDetectorModel());
  await writeFile(join(dir, '.xuemint', 'models', 'face-mesh.onnx'), faceMeshModel());
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('rank 8 CLI: MobileSAM subject prompts and Face Landmarker pipeline', () => {
  it('isolates a subject with --sam and a seed, point and box prompt', async () => {
    expect((await cli(['add', dir, '--asset', fixture, '--at', '0', '--duration', '1'])).code).toBe(0);
    const project = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as { tracks: Array<{ clips: Array<{ id: string }> }> };
    const clipId = project.tracks[0]!.clips[0]!.id;
    const solved = await cli([
      'subject',
      dir,
      'apply',
      clipId,
      '--sam',
      '--seed',
      '0.5,0.5',
      '--sam-encoder',
      '.xuemint/models/sam-enc.onnx',
      '--sam-decoder',
      '.xuemint/models/sam-dec.onnx',
      '--points',
      '8',
      '--no-store',
    ]);
    expect(solved.code).toBe(0);
    const subject = JSON.parse(solved.out.join('\n')) as { coverage: number; sampleCount: number; path: Array<{ points: unknown[] }> };
    expect(subject.sampleCount).toBe(1);
    expect(subject.coverage).toBeGreaterThan(0.2);
    expect(subject.coverage).toBeLessThan(0.3);
    expect(subject.path[0]!.points).toHaveLength(8);
    const prompted = await cli([
      'subject',
      dir,
      'apply',
      clipId,
      '--point',
      '0.5,0.5:fg',
      '--box',
      '0.25,0.25,0.75,0.75',
      '--sam-encoder',
      '.xuemint/models/sam-enc.onnx',
      '--sam-decoder',
      '.xuemint/models/sam-dec.onnx',
      '--points',
      '8',
      '--no-store',
    ]);
    expect(prompted.code).toBe(0);
    expect(JSON.parse(prompted.out.join('\n'))).toMatchObject({ sampleCount: 1 });
    const missing = await cli([
      'subject',
      dir,
      'apply',
      clipId,
      '--sam',
      '--sam-encoder',
      '.xuemint/models/sam-enc.onnx',
      '--sam-decoder',
      '.xuemint/models/sam-dec.onnx',
      '--no-store',
    ]);
    expect(missing.code).not.toBe(0);
    expect(missing.err.join('\n')).toMatch(/needs a prompt/);
  });

  it('runs the Face Landmarker pipeline with --preset and --detector', async () => {
    expect((await cli(['add', dir, '--asset', fixture, '--at', '0', '--duration', '1'])).code).toBe(0);
    const project = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as { tracks: Array<{ clips: Array<{ id: string }> }> };
    const clipId = project.tracks[0]!.clips[0]!.id;
    const result = await cli([
      'tracking',
      dir,
      'landmarks',
      clipId,
      '--preset',
      '.xuemint/models/face-mesh.onnx',
      '--detector',
      '.xuemint/models/face-det.onnx',
      '--no-refine',
    ]);
    expect(result.code).toBe(0);
    const parsed = JSON.parse(result.out.join('\n')) as { count: number; faces: Array<{ count: number; score: number; regions: { outline: unknown[]; landmarks: Record<string, unknown> } }> };
    expect(parsed.count).toBe(1);
    expect(parsed.faces[0]!.count).toBe(478);
    expect(parsed.faces[0]!.score).toBeGreaterThan(0.99);
    expect(parsed.faces[0]!.regions.outline).toHaveLength(36);
    expect(parsed.faces[0]!.regions.landmarks.noseTip).toBeDefined();
    const out = join(root, 'faces.json');
    const written = await cli([
      'tracking',
      dir,
      'landmarks',
      clipId,
      '--model',
      '.xuemint/models/face-mesh.onnx',
      '--detect',
      '--detector',
      '.xuemint/models/face-det.onnx',
      '--no-refine',
      '--out',
      out,
    ]);
    expect(written.code).toBe(0);
    expect(JSON.parse(await readFile(out, 'utf8'))).toMatchObject({ count: 1 });
  });
});
