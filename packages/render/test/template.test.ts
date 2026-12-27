import { execFile } from 'node:child_process';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { exportStill, prepareCompositions, prepareShapes, renderProject, resolveFfmpeg, type FfmpegPaths } from '../src/index.js';

function run(bin: string, args: string[]): Promise<{ stdout: Buffer; stderr: Buffer }> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 32 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve({ stdout, stderr });
    });
  });
}

async function pixelAt(file: string, at: number, x: number, y: number): Promise<{ r: number; g: number; b: number }> {
  const { stdout } = await run('ffmpeg', [
    '-ss',
    String(at),
    '-i',
    file,
    '-frames:v',
    '1',
    '-vf',
    `crop=2:2:${x}:${y},format=rgb24`,
    '-f',
    'rawvideo',
    'pipe:1',
  ]);
  expect(stdout.length).toBeGreaterThanOrEqual(12);
  const sum = [0, 0, 0];
  for (let pixel = 0; pixel < 4; pixel += 1) {
    for (let channel = 0; channel < 3; channel += 1) sum[channel]! += stdout[pixel * 3 + channel]!;
  }
  return { r: sum[0]! / 4, g: sum[1]! / 4, b: sum[2]! / 4 };
}

async function countPixels(file: string, at: number, test: (r: number, g: number, b: number) => boolean): Promise<number> {
  const { stdout } = await run('ffmpeg', ['-ss', String(at), '-i', file, '-frames:v', '1', '-vf', 'format=rgb24', '-f', 'rawvideo', 'pipe:1']);
  let count = 0;
  for (let i = 0; i + 2 < stdout.length; i += 3) {
    if (test(stdout[i]!, stdout[i + 1]!, stdout[i + 2]!)) count += 1;
  }
  return count;
}

let paths: FfmpegPaths;
let dir: string;

const TITLE_PROPS = [
  { id: 'title', label: 'Title', target: { clipId: 'clp_title', property: 'text' }, default: 'AAAA' },
  { id: 'accent', label: 'Accent', target: { clipId: 'clp_title', property: 'textColor' }, default: '#FFFFFF' },
  { id: 'bar', label: 'Bar colour', target: { clipId: 'clp_bar', property: 'fill' }, default: '#FF0000' },
  { id: 'length', label: 'Length', target: { clipId: 'clp_bar', property: 'duration' }, default: 2, minimum: 0.5, maximum: 10 },
];

function titleComp(): Record<string, unknown> {
  return {
    id: 'cmp_title',
    name: 'Title',
    tracks: [
      {
        id: 'trk_title',
        kind: 'video',
        clips: [
          { id: 'clp_title', start: 0, duration: 2, text: { value: 'AAAA', color: '#FFFFFF', fontSize: 100, x: 0.5, y: 0.35 } },
          {
            id: 'clp_bar',
            start: 0,
            duration: 2,
            shape: { shapes: [{ kind: 'rect', center: { x: 0.5, y: 0.8 }, size: { w: 0.6, h: 0.08 }, fill: { enabled: true, color: '#FF0000', opacity: 1, gradient: null } }] },
          },
        ],
      },
    ],
  };
}

function doc(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 4,
    id: 'prj_tpl_render',
    name: 'Template render',
    width: 320,
    height: 180,
    fps: 10,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    compositions: [titleComp()],
    templates: [{ id: 'tpl_title', name: 'Title package', compId: 'cmp_title', properties: TITLE_PROPS }],
    tracks: [],
    ...overrides,
  };
}

function twoInstances(): Project {
  return parseProject(
    doc({
      tracks: [
        {
          id: 'trk_root',
          kind: 'video',
          clips: [
            { id: 'clp_a', compId: 'cmp_title', start: 0, duration: 1, templateValues: { title: 'AAAA', accent: '#FFFFFF', bar: '#FF0000' } },
            { id: 'clp_b', compId: 'cmp_title', start: 1, duration: 1, templateValues: { title: 'BBBB', accent: '#00FF00', bar: '#0000FF' } },
          ],
        },
      ],
    }),
  );
}

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-template-'));
});

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('template render', () => {
  it('renders two instances of one template with their own text colour and bar colour', async () => {
    const project = twoInstances();
    const first = await exportStill(project, { projectDir: dir, at: 0.5, outPath: join(dir, 'inst-a.png') });
    const second = await exportStill(project, { projectDir: dir, at: 1.5, outPath: join(dir, 'inst-b.png') });
    const barA = await pixelAt(first.outPath, 0, 160, 144);
    const barB = await pixelAt(second.outPath, 0, 160, 144);
    expect(barA.r).toBeGreaterThan(180);
    expect(barA.g).toBeLessThan(80);
    expect(barA.b).toBeLessThan(80);
    expect(barB.b).toBeGreaterThan(180);
    expect(barB.r).toBeLessThan(80);
    expect(barB.g).toBeLessThan(80);
    const whiteA = await countPixels(first.outPath, 0, (r, g, b) => r > 200 && g > 200 && b > 200);
    const greenA = await countPixels(first.outPath, 0, (r, g, b) => g > 150 && r < 100 && b < 100);
    const whiteB = await countPixels(second.outPath, 0, (r, g, b) => r > 200 && g > 200 && b > 200);
    const greenB = await countPixels(second.outPath, 0, (r, g, b) => g > 150 && r < 100 && b < 100);
    expect(whiteA).toBeGreaterThan(80);
    expect(greenA).toBe(0);
    expect(greenB).toBeGreaterThan(80);
    expect(whiteB).toBe(0);
  });

  it('applies a duration override to the bound clip inside the instance', async () => {
    const project = parseProject(
      doc({
        tracks: [
          {
            id: 'trk_root',
            kind: 'video',
            clips: [
              { id: 'clp_short', compId: 'cmp_title', start: 0, duration: 2, templateValues: { bar: '#00FF00', length: 1 } },
            ],
          },
        ],
      }),
    );
    const still = await exportStill(project, { projectDir: dir, at: 1.5, outPath: join(dir, 'short.png') });
    const bar = await pixelAt(still.outPath, 0, 160, 144);
    expect(bar.r).toBeLessThan(40);
    expect(bar.g).toBeLessThan(40);
    expect(bar.b).toBeLessThan(40);
    const early = await exportStill(project, { projectDir: dir, at: 0.5, outPath: join(dir, 'short-early.png') });
    const earlyBar = await pixelAt(early.outPath, 0, 160, 144);
    expect(earlyBar.g).toBeGreaterThan(180);
    expect(earlyBar.r).toBeLessThan(80);
  });

  it('content-addresses each instance variant and reuses it on the next render', async () => {
    const project = twoInstances();
    const cacheDir = await mkdtemp(join(tmpdir(), 'xuemint-template-cache-'));
    const shapes = await prepareShapes(project, { projectDir: cacheDir, fps: project.fps });
    const prepared = await prepareCompositions(project, { projectDir: cacheDir, ffmpeg: paths.ffmpeg, shapeFiles: shapes.files });
    expect(Object.keys(prepared.files)).toEqual(['cmp_title']);
    expect(Object.keys(prepared.clipCompFiles).sort()).toEqual(['clp_a', 'clp_b']);
    expect(prepared.clipCompFiles.clp_a!.file).not.toBe(prepared.clipCompFiles.clp_b!.file);
    expect(prepared.clipCompFiles.clp_a!.file).not.toBe(prepared.files.cmp_title!.file);
    const compsDir = join(cacheDir, '.xuemint', 'comps');
    const before = (await readdir(compsDir)).filter((name) => name.endsWith('.mkv')).sort();
    expect(before.length).toBe(3);
    const again = await prepareCompositions(project, { projectDir: cacheDir, ffmpeg: paths.ffmpeg, shapeFiles: shapes.files });
    expect(again.clipCompFiles.clp_a!.file).toBe(prepared.clipCompFiles.clp_a!.file);
    expect(again.clipCompFiles.clp_b!.file).toBe(prepared.clipCompFiles.clp_b!.file);
    const after = (await readdir(compsDir)).filter((name) => name.endsWith('.mkv')).sort();
    expect(after).toEqual(before);
    const changed = parseProject(
      doc({
        tracks: [
          {
            id: 'trk_root',
            kind: 'video',
            clips: [{ id: 'clp_a', compId: 'cmp_title', start: 0, duration: 1, templateValues: { bar: '#FFFF00' } }],
          },
        ],
      }),
    );
    const next = await prepareCompositions(changed, { projectDir: cacheDir, ffmpeg: paths.ffmpeg, shapeFiles: shapes.files });
    expect(next.clipCompFiles.clp_a!.file).not.toBe(prepared.clipCompFiles.clp_a!.file);
    const grown = (await readdir(compsDir)).filter((name) => name.endsWith('.mkv'));
    expect(grown.length).toBe(4);
    await rm(cacheDir, { recursive: true, force: true });
  });

  it('renders a film whose two cuts are two instances of the same template', async () => {
    const project = twoInstances();
    const out = join(dir, 'two-instances.mp4');
    const result = await renderProject(project, { projectDir: dir, outPath: out, format: 'h264' });
    expect(result.frames).toBe(20);
    const firstBar = await pixelAt(out, 0.5, 160, 144);
    const secondBar = await pixelAt(out, 1.5, 160, 144);
    expect(firstBar.r).toBeGreaterThan(180);
    expect(firstBar.b).toBeLessThan(80);
    expect(secondBar.b).toBeGreaterThan(180);
    expect(secondBar.r).toBeLessThan(80);
  });

  it('applies a template instance nested inside another composition', async () => {
    const project = parseProject(
      doc({
        compositions: [
          titleComp(),
          {
            id: 'cmp_outer',
            name: 'Outer',
            tracks: [
              {
                id: 'trk_outer',
                kind: 'video',
                clips: [{ id: 'clp_inner', compId: 'cmp_title', start: 0, duration: 2, templateValues: { bar: '#00FF00', accent: '#0000FF' } }],
              },
            ],
          },
        ],
        tracks: [{ id: 'trk_root', kind: 'video', clips: [{ id: 'clp_outer', compId: 'cmp_outer', start: 0, duration: 2 }] }],
      }),
    );
    const still = await exportStill(project, { projectDir: dir, at: 0.5, outPath: join(dir, 'nested.png') });
    const bar = await pixelAt(still.outPath, 0, 160, 144);
    expect(bar.g).toBeGreaterThan(180);
    expect(bar.r).toBeLessThan(80);
    expect(bar.b).toBeLessThan(80);
    const blue = await countPixels(still.outPath, 0, (r, g, b) => b > 150 && r < 100 && g < 100);
    expect(blue).toBeGreaterThan(80);
  });
});
