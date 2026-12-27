import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, type Project, type Subject } from '@xuemint/schema';
import { exportStill, isolateSubject, renderProject, resolveFfmpeg, type FfmpegPaths } from '../src/index.js';

const W = 320;
const H = 180;

function run(bin: string, args: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 64 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve(stdout);
    });
  });
}

async function frameRgb(file: string): Promise<Buffer> {
  return run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
}

function pixel(data: Buffer, x: number, y: number): [number, number, number] {
  const i = (y * W + x) * 3;
  return [data[i]!, data[i + 1]!, data[i + 2]!];
}

let paths: FfmpegPaths;
let dir: string;

function baseDoc(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 4,
    id: 'prj_subject_render',
    name: 'Subject render',
    width: W,
    height: H,
    fps: 10,
    background: '#0000ff',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      { id: 'ast_s', kind: 'video', path: 'assets/subject.mp4', duration: 2, width: W, height: H },
      { id: 'ast_g', kind: 'video', path: 'assets/green.mp4', duration: 2, width: W, height: H },
    ],
    tracks: [{ id: 'trk_v', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_s', start: 0, duration: 2, in: 0 }] }],
    ...overrides,
  };
}

let solved: Awaited<ReturnType<typeof isolateSubject>>;

function subjectProject(mode: 'show' | 'hide'): Project {
  const subject: Subject = { ...solved.subject, mode };
  return parseProject(
    baseDoc({
      tracks: [
        {
          id: 'trk_v',
          kind: 'video',
          clips: [{ id: 'clp_a', assetId: 'ast_s', start: 0, duration: 2, in: 0, subject }],
        },
      ],
    }),
  );
}

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-subject-render-'));
  const assets = join(dir, 'assets');
  await mkdir(assets, { recursive: true });
  await run(paths.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', `color=c=0x202020:s=${W}x${H}:r=10:d=2`,
    '-f', 'lavfi', '-i', 'color=c=red:s=40x40:r=10:d=2',
    '-filter_complex', "[0:v][1:v]overlay=x='60+80*t':y='70':shortest=1",
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(assets, 'subject.mp4'),
  ]);
  await run(paths.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', `color=c=green:s=${W}x${H}:r=10:d=2`,
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(assets, 'green.mp4'),
  ]);
  const project = parseProject(baseDoc());
  solved = await isolateSubject(project, dir, { clipId: 'clp_a', ffmpeg: paths.ffmpeg });
});

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('subject isolation with real ffmpeg (A38)', () => {
  it('isolates the moving square across the clip', () => {
    expect(solved.subject.mode).toBe('show');
    expect(solved.subject.sampleCount).toBe(20);
    expect(solved.subject.points).toBe(24);
    expect(solved.subject.maskId).toBe('subject');
    expect(solved.samples).toHaveLength(20);
    expect(solved.mask.id).toBe('subject');
    expect(solved.mask.shape).toBe('polygon');
    expect(solved.mask.keyframes).toHaveLength(20);
    expect(solved.coverage).toBeGreaterThan(0.015);
    expect(solved.coverage).toBeLessThan(0.05);
    const first = solved.samples[0]!;
    const xs = first.points.map((point) => point.x);
    const ys = first.points.map((point) => point.y);
    expect(Math.min(...xs)).toBeGreaterThan(0.15);
    expect(Math.min(...xs)).toBeLessThan(0.22);
    expect(Math.max(...xs)).toBeGreaterThan(0.28);
    expect(Math.max(...xs)).toBeLessThan(0.36);
    expect(Math.min(...ys)).toBeGreaterThan(0.34);
    expect(Math.min(...ys)).toBeLessThan(0.43);
    expect(Math.max(...ys)).toBeGreaterThan(0.56);
    expect(Math.max(...ys)).toBeLessThan(0.66);
    const last = solved.samples[solved.samples.length - 1]!;
    const lastXs = last.points.map((point) => point.x);
    expect(Math.min(...lastXs)).toBeGreaterThan(0.6);
    expect(Math.max(...lastXs)).toBeGreaterThan(0.74);
    expect(last.at).toBeCloseTo(1.9, 3);
  });

  it('cuts the subject out in show mode and leaves the background in hide mode', async () => {
    const show = subjectProject('show');
    const showMid = await exportStill(show, { projectDir: dir, at: 0.5, outPath: join(dir, 'show-mid.png'), ffmpegPath: paths.ffmpeg });
    const showFrame = await frameRgb(showMid.outPath);
    const centre = pixel(showFrame, 120, 90);
    expect(centre[0]).toBeGreaterThan(180);
    expect(centre[1]).toBeLessThan(90);
    const corner = pixel(showFrame, 10, 10);
    expect(corner[2]).toBeGreaterThan(180);
    expect(corner[0]).toBeLessThan(80);
    const showLate = await exportStill(show, { projectDir: dir, at: 1.5, outPath: join(dir, 'show-late.png'), ffmpegPath: paths.ffmpeg });
    const lateFrame = await frameRgb(showLate.outPath);
    expect(pixel(lateFrame, 200, 90)[0]).toBeGreaterThan(180);
    expect(pixel(lateFrame, 120, 90)[2]).toBeGreaterThan(180);

    const hide = subjectProject('hide');
    const hideMid = await exportStill(hide, { projectDir: dir, at: 0.5, outPath: join(dir, 'hide-mid.png'), ffmpegPath: paths.ffmpeg });
    const hideFrame = await frameRgb(hideMid.outPath);
    const hole = pixel(hideFrame, 120, 90);
    expect(hole[2]).toBeGreaterThan(180);
    expect(hole[0]).toBeLessThan(80);
    const grey = pixel(hideFrame, 10, 10);
    expect(grey[0]).toBeGreaterThan(20);
    expect(grey[0]).toBeLessThan(60);
    expect(grey[2]).toBeLessThan(60);
  });

  it('drives the subject-reveal transition with the isolated cutout', async () => {
    const subject: Subject = { ...solved.subject, mode: 'show' };
    const project = parseProject(
      baseDoc({
        tracks: [
          {
            id: 'trk_v',
            kind: 'video',
            clips: [
              { id: 'clp_a', assetId: 'ast_s', start: 0, duration: 2, in: 0, subject },
              { id: 'clp_b', assetId: 'ast_g', start: 2, duration: 1, in: 0, transition: { kind: 'subject-reveal', duration: 0.6 } },
            ],
          },
        ],
      }),
    );
    const before = await exportStill(project, { projectDir: dir, at: 0.5, outPath: join(dir, 'sr-before.png'), ffmpegPath: paths.ffmpeg });
    const beforeFrame = await frameRgb(before.outPath);
    expect(pixel(beforeFrame, 120, 90)[0]).toBeGreaterThan(180);
    expect(pixel(beforeFrame, 10, 10)[2]).toBeGreaterThan(180);

    const hold = await exportStill(project, { projectDir: dir, at: 2.1, outPath: join(dir, 'sr-hold.png'), ffmpegPath: paths.ffmpeg });
    const holdFrame = await frameRgb(hold.outPath);
    const holdCentre = pixel(holdFrame, 232, 90);
    expect(holdCentre[0]).toBeGreaterThan(170);
    expect(holdCentre[1]).toBeLessThan(90);
    const holdCorner = pixel(holdFrame, 10, 10);
    expect(holdCorner[1]).toBeGreaterThan(120);
    expect(holdCorner[0]).toBeLessThan(80);

    const after = await exportStill(project, { projectDir: dir, at: 2.8, outPath: join(dir, 'sr-after.png'), ffmpegPath: paths.ffmpeg });
    const afterFrame = await frameRgb(after.outPath);
    expect(pixel(afterFrame, 232, 90)[1]).toBeGreaterThan(120);
    expect(pixel(afterFrame, 232, 90)[0]).toBeLessThan(80);
  });

  it('feeds the subject mask into track matte compositing', async () => {
    const subject: Subject = { ...solved.subject, mode: 'show' };
    const project = parseProject(
      baseDoc({
        tracks: [
          {
            id: 'trk_v',
            kind: 'video',
            clips: [
              { id: 'clp_a', assetId: 'ast_s', start: 0, duration: 2, in: 0, subject },
              { id: 'clp_b', assetId: 'ast_g', start: 0, duration: 2, in: 0, matte: { clipId: 'clp_a', mode: 'alpha' } },
            ],
          },
        ],
      }),
    );
    const still = await exportStill(project, { projectDir: dir, at: 0.5, outPath: join(dir, 'matte.png'), ffmpegPath: paths.ffmpeg });
    const frame = await frameRgb(still.outPath);
    const centre = pixel(frame, 120, 90);
    expect(centre[1]).toBeGreaterThan(120);
    expect(centre[0]).toBeLessThan(90);
    const corner = pixel(frame, 10, 10);
    expect(corner[2]).toBeGreaterThan(180);
    expect(corner[1]).toBeLessThan(90);
  });

  it('renders the isolated film matching the stills', async () => {
    const project = subjectProject('show');
    const out = join(dir, 'subject.mp4');
    const result = await renderProject(project, { projectDir: dir, outPath: out, ffmpegPath: paths.ffmpeg });
    expect(result.frames).toBe(20);
    const filmMid = await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', '0.5', '-i', out, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
    expect(pixel(filmMid, 120, 90)[0]).toBeGreaterThan(180);
    expect(pixel(filmMid, 10, 10)[2]).toBeGreaterThan(180);
    const filmLate = await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', '1.5', '-i', out, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
    expect(pixel(filmLate, 200, 90)[0]).toBeGreaterThan(180);
    expect(pixel(filmLate, 120, 90)[2]).toBeGreaterThan(180);
  });
});
