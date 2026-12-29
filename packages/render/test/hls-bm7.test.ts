import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defaultOutForFormat, encodersForFormat, exportFormatSpec, parseProject, type Project } from '@xuemint/schema';
import { hlsOutputArgs, renderProject, resolveFfmpeg } from '../src/index.js';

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

beforeAll(async () => {
  const paths = await resolveFfmpeg();
  ffmpeg = paths.ffmpeg;
  dir = await mkdtemp(join(tmpdir(), 'xuemint hls '));
  await mkdir(join(dir, 'assets'), { recursive: true });
  await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=red:s=${W}x${H}`, '-frames:v', '1', join(dir, 'assets', 'red.png')]);
  previousEncoder = process.env.XUEMINT_ENCODER;
  process.env.XUEMINT_ENCODER = 'libx264';
});

afterAll(async () => {
  if (previousEncoder === undefined) delete process.env.XUEMINT_ENCODER;
  else process.env.XUEMINT_ENCODER = previousEncoder;
  await rm(dir, { recursive: true, force: true });
});

function project(): Project {
  return parseProject({
    schemaVersion: 4,
    revision: 0,
    updatedAt: new Date(0).toISOString(),
    id: 'prj_hls',
    name: 'HLS',
    width: W,
    height: H,
    fps: 10,
    background: '#000000',
    assets: [{ id: 'ast_red', kind: 'image', path: 'assets/red.png', duration: 2, width: W, height: H }],
    tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_red', assetId: 'ast_red', start: 0, duration: 1, in: 0 }] }],
  });
}

describe('BM7 HLS output', () => {
  it('describes the HLS format and its muxer arguments', () => {
    const spec = exportFormatSpec('hls');
    expect(spec.extension).toBe('.m3u8');
    expect(spec.muxer).toBe('hls');
    expect(spec.audio).toBe('aac');
    expect(spec.alpha).toBe(false);
    expect(defaultOutForFormat('hls')).toBe('film.m3u8');
    expect(encodersForFormat('hls', 'win32')[0]).toBe('h264_nvenc');
    expect(hlsOutputArgs('/out/film.m3u8.part')).toEqual([
      '-hls_time',
      '4',
      '-hls_playlist_type',
      'vod',
      '-hls_list_size',
      '0',
      '-hls_segment_filename',
      '/out/film-seg%03d.ts',
    ]);
  });

  it('renders an HLS playlist with MPEG-TS segments that players can decode', async () => {
    const outPath = join(dir, 'out', 'film.m3u8');
    const rendered = await renderProject(project(), { projectDir: dir, outPath, format: 'hls', ffmpegPath: ffmpeg });
    expect(rendered.frames).toBe(10);
    const playlist = await readFile(outPath, 'utf8');
    expect(playlist).toContain('#EXTM3U');
    expect(playlist).toContain('#EXT-X-ENDLIST');
    expect(playlist).toContain('film-seg000.ts');
    const files = await readdir(join(dir, 'out'));
    expect(files).toContain('film-seg000.ts');
    const frame = await run(ffmpeg, ['-i', outPath, '-frames:v', '1', '-vf', 'format=rgb24', '-f', 'rawvideo', 'pipe:1']);
    expect(frame.length).toBe(W * H * 3);
    expect(frame[0]).toBeGreaterThan(200);
    expect(frame[2]).toBeLessThan(40);
  });
});
