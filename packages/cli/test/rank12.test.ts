import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { exportAaf, exportEdl, exportFcpxml, exportOmf, exportOtio } from '@xuemint/core';
import { parseProject } from '@xuemint/schema';
import { run } from '../src/run.js';

type Lines = { out: string[]; err: string[] };

let root: string;
let dir: string;

function makeIo(lines: Lines): Parameters<typeof run>[1] {
  return { out: (line) => lines.out.push(line), err: (line) => lines.err.push(line), cwd: root, env: {} };
}

async function cli(argv: string[]): Promise<{ code: number; out: string[]; err: string[] }> {
  const lines: Lines = { out: [], err: [] };
  const code = await run(argv, makeIo(lines));
  return { code, ...lines };
}

function ffmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], (error) => (error ? reject(error) : resolve()));
  });
}

function sourceProject() {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_cli_rank12_src',
    name: 'Source Timeline',
    width: 64,
    height: 36,
    fps: 10,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      { id: 'ast_v', kind: 'video', path: 'media/shot.mp4', duration: 2, width: 64, height: 36, hasAudio: false },
      { id: 'ast_a', kind: 'audio', path: 'media/tone.wav', duration: 2, width: null, height: null, hasAudio: true },
    ],
    compositions: [],
    tracks: [
      {
        id: 'trk_v',
        kind: 'video',
        name: 'Video 1',
        clips: [{ id: 'clp_v', assetId: 'ast_v', start: 0, duration: 1, in: 0.5, speed: 1, volume: 1, text: null }],
      },
      {
        id: 'trk_a',
        kind: 'audio',
        name: 'Audio 1',
        clips: [{ id: 'clp_a', assetId: 'ast_a', start: 0, duration: 1, in: 0, speed: 1, volume: 1, text: null }],
      },
    ],
  });
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint-cli-rank12-'));
  dir = join(root, 'film');
  expect((await cli(['new', dir, '--size', '64x36', '--fps', '10'])).code).toBe(0);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('rank 12 CLI timeline imports', () => {
  it('imports FCPXML, OTIO, EDL, AAF and OMF files and copies their media into the project', async () => {
    await mkdir(join(root, 'media'), { recursive: true });
    await ffmpeg(['-f', 'lavfi', '-i', 'testsrc=size=64x36:rate=10:duration=2', '-pix_fmt', 'yuv420p', join(root, 'media', 'shot.mp4')]);
    await ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2:sample_rate=48000', join(root, 'media', 'tone.wav')]);
    const source = sourceProject();
    await writeFile(join(root, 'timeline.fcpxml'), exportFcpxml(source), 'utf8');
    await writeFile(join(root, 'timeline.otio'), exportOtio(source), 'utf8');
    await writeFile(join(root, 'timeline.edl'), exportEdl(source), 'utf8');
    await writeFile(join(root, 'timeline.aaf'), exportAaf(source, { now: new Date('2026-01-02T03:04:05Z') }));
    await writeFile(join(root, 'timeline.omf'), exportOmf(source));

    const otio = await cli(['interop', dir, 'otio-import', '--file', 'timeline.otio', '--at', '1', '--json']);
    expect(otio.code).toBe(0);
    expect(JSON.parse(otio.out.at(-1)!)).toMatchObject({ ok: true, format: 'otio', name: 'Source Timeline', fps: 10, tracks: 2, clips: 2, missing: [] });

    const fcpxml = await cli(['interop', dir, 'fcpxml-import', '--file', 'timeline.fcpxml', '--json']);
    expect(fcpxml.code).toBe(0);
    expect(JSON.parse(fcpxml.out.at(-1)!)).toMatchObject({ ok: true, format: 'fcpxml', width: 64, height: 36, fps: 10, tracks: 2, clips: 2 });

    const edl = await cli(['interop', dir, 'edl-import', '--file', 'timeline.edl', '--fps', '10', '--json']);
    expect(edl.code).toBe(0);
    expect(JSON.parse(edl.out.at(-1)!)).toMatchObject({ ok: true, format: 'edl', fps: 10, tracks: 2, clips: 2 });

    const aaf = await cli(['interop', dir, 'aaf-import', '--file', 'timeline.aaf', '--json']);
    expect(aaf.code).toBe(0);
    expect(JSON.parse(aaf.out.at(-1)!)).toMatchObject({ ok: true, format: 'aaf', width: 64, height: 36, fps: 10, tracks: 2, clips: 2 });

    const omf = await cli(['interop', dir, 'omf-import', '--file', 'timeline.omf', '--json']);
    expect(omf.code).toBe(0);
    expect(JSON.parse(omf.out.at(-1)!)).toMatchObject({ ok: true, format: 'omf', fps: 10, tracks: 1, clips: 1 });

    const project = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      assets: Array<{ id: string; kind: string; path: string }>;
      tracks: Array<{ id: string; kind: string; name: string; clips: Array<{ assetId: string | null; start: number; duration: number; in: number }> }>;
    };
    expect(project.assets.length).toBe(2);
    expect(project.assets.map((asset) => asset.kind).sort()).toEqual(['audio', 'video']);
    const importedClips = project.tracks.flatMap((track) => track.clips);
    expect(importedClips.length).toBe(9);
    const atOne = importedClips.find((clip) => clip.start === 1 && clip.duration === 1);
    expect(atOne).toBeDefined();
    expect(importedClips.some((clip) => clip.in === 0.5)).toBe(true);
    const assetPaths = project.assets.map((asset) => asset.path);
    for (const clip of importedClips) expect(assetPaths).toContain(project.assets.find((asset) => asset.id === clip.assetId)!.path);
  }, 30_000);

  it('reports missing media and rejects timelines with no available clips', async () => {
    const timeline = {
      OTIO_SCHEMA: 'Timeline.1',
      name: 'Missing',
      tracks: {
        OTIO_SCHEMA: 'Stack.1',
        children: [
          {
            OTIO_SCHEMA: 'Track.1',
            name: 'V1',
            kind: 'Video',
            children: [
              {
                OTIO_SCHEMA: 'Clip.1',
                name: 'gone',
                source_range: { OTIO_SCHEMA: 'TimeRange.1', start_time: { rate: 10, value: 0 }, duration: { rate: 10, value: 10 } },
                media_reference: { OTIO_SCHEMA: 'ExternalReference.1', target_url: 'media/missing.mp4' },
              },
            ],
          },
        ],
      },
    };
    await writeFile(join(root, 'missing.otio'), JSON.stringify(timeline), 'utf8');
    const missing = await cli(['interop', dir, 'otio-import', '--file', 'missing.otio', '--json']);
    expect(missing.code).toBe(1);
    const missingReport = JSON.parse(missing.out.at(-1)!) as { code: string; message: string; details: { missing: string[] } };
    expect(missingReport.code).toBe('INVALID_ARGS');
    expect(missingReport.message).toContain('no clips with available media');
    expect(missingReport.details.missing).toEqual(['media/missing.mp4']);

    await writeFile(join(root, 'broken.fcpxml'), '<fcpxml><sequence></fcpxml>', 'utf8');
    const broken = await cli(['interop', dir, 'fcpxml-import', '--file', 'broken.fcpxml']);
    expect(broken.code).toBe(1);
    expect(broken.err.join('\n')).toMatch(/closing tag/i);
  });
});
