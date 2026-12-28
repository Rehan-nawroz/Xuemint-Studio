import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { linkValueAt, parseProject, type Project } from '@xuemint/schema';
import { compile, exportStill, resolveFfmpeg, type FfmpegPaths } from '../src/index.js';

function run(bin: string, args: string[]): Promise<{ stdout: Buffer; stderr: Buffer }> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 32 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve({ stdout, stderr });
    });
  });
}

async function pixelAt(file: string, x: number, y: number): Promise<{ r: number; g: number; b: number }> {
  const { stdout } = await run('ffmpeg', [
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    file,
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

let paths: FfmpegPaths;
let dir: string;

const asset = (id: string, kind: 'video' | 'audio', file: string) => ({
  id,
  kind,
  path: `assets/${file}`,
  duration: 2,
  width: kind === 'audio' ? null : 320,
  height: kind === 'audio' ? null : 180,
  hasAudio: kind === 'audio',
});

const analysis = {
  assetId: 'ast_tone',
  bpm: 120,
  beatInterval: 0.5,
  beats: [0.5, 1.0],
  onsets: [0.25],
  energy: { start: 0, hop: 0.5, values: [0, 0.5, 1, 0.5] },
};

function baseDoc(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 4,
    id: 'prj_audio_render',
    name: 'Audio link render',
    width: 320,
    height: 180,
    fps: 20,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [asset('ast_red', 'video', 'red.mp4'), asset('ast_tone', 'audio', 'tone.wav')],
    audio: [analysis],
    tracks: [],
    ...overrides,
  };
}

const videoTrack = (id: string, clips: Array<Record<string, unknown>>) => ({ id, kind: 'video', clips });
const audioTrack = (id: string, clips: Array<Record<string, unknown>>) => ({ id, kind: 'audio', clips });

const isRed = (p: { r: number; g: number; b: number }): boolean => p.r > 170 && p.g < 70 && p.b < 70;
const isBlack = (p: { r: number; g: number; b: number }): boolean => p.r < 30 && p.g < 30 && p.b < 30;

async function still(project: Project, at: number, name: string): Promise<string> {
  const result = await exportStill(project, { projectDir: dir, at, outPath: join(dir, name) });
  return result.outPath;
}

async function meanDb(file: string, start: number, end: number): Promise<number> {
  const { stderr } = await run(paths.ffmpeg, ['-hide_banner', '-i', join(dir, file), '-af', `atrim=${start}:${end},volumedetect`, '-f', 'null', '-']);
  const match = stderr.toString('utf8').match(/mean_volume:\s*(-?[\d.]+) dB/);
  if (!match) throw new Error(`no mean_volume in ${stderr.toString('utf8').slice(-500)}`);
  return Number(match[1]);
}

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-audio-link-'));
  const assets = join(dir, 'assets');
  await mkdir(assets, { recursive: true });
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=10:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(assets, 'red.mp4')]);
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=2', '-c:a', 'pcm_s16le', join(assets, 'tone.wav')]);
});

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('audio-driven link render', () => {
  it('pulses a clip scale on every beat with a linear decay, matching the schema value', async () => {
    const project = parseProject(
      baseDoc({
        tracks: [
          videoTrack('trk_v', [{ id: 'clp_red', assetId: 'ast_red', start: 0, duration: 2, in: 0 }]),
          audioTrack('trk_a', [{ id: 'clp_tone', assetId: 'ast_tone', start: 0, duration: 2, in: 0 }]),
        ],
        links: [
          {
            id: 'lnk_pulse',
            target: { kind: 'clip', clipId: 'clp_red', property: 'scale' },
            source: { kind: 'audio', clipId: 'clp_tone', feature: 'beat', decay: 0.2 },
            map: { scale: 0.5, offset: 0.5 },
          },
        ],
      }),
    );
    const target = { kind: 'clip' as const, clipId: 'clp_red', property: 'scale' as const };
    expect(linkValueAt(project, target, 0.5)).toBeCloseTo(1, 6);
    expect(linkValueAt(project, target, 0.7)).toBeCloseTo(0.5, 6);
    const peak = await pixelAt(await still(project, 0.5, 'beat-peak.png'), 10, 10);
    const decayed = await pixelAt(await still(project, 0.7, 'beat-decay.png'), 10, 10);
    const centre = await pixelAt(await still(project, 0.7, 'beat-decay.png'), 160, 90);
    expect(isRed(peak)).toBe(true);
    expect(isBlack(decayed)).toBe(true);
    expect(isRed(centre)).toBe(true);
  });

  it('ramps an opacity impulse with attack and decay', async () => {
    const project = parseProject(
      baseDoc({
        tracks: [
          videoTrack('trk_v', [{ id: 'clp_red', assetId: 'ast_red', start: 0, duration: 2, in: 0 }]),
          audioTrack('trk_a', [{ id: 'clp_tone', assetId: 'ast_tone', start: 0, duration: 2, in: 0 }]),
        ],
        links: [
          {
            id: 'lnk_glow',
            target: { kind: 'clip', clipId: 'clp_red', property: 'opacity' },
            source: { kind: 'audio', clipId: 'clp_tone', feature: 'beat', attack: 0.1, decay: 0.2 },
          },
        ],
      }),
    );
    const target = { kind: 'clip' as const, clipId: 'clp_red', property: 'opacity' as const };
    expect(linkValueAt(project, target, 0.55)).toBeCloseTo(0.5, 6);
    expect(linkValueAt(project, target, 0.6)).toBeCloseTo(1, 6);
    expect(linkValueAt(project, target, 0.7)).toBeCloseTo(0.5, 6);
    expect(linkValueAt(project, target, 0.8)).toBeCloseTo(0, 6);
    const rising = await pixelAt(await still(project, 0.55, 'attack-rise.png'), 160, 90);
    const peak = await pixelAt(await still(project, 0.6, 'attack-peak.png'), 160, 90);
    const falling = await pixelAt(await still(project, 0.7, 'attack-fall.png'), 160, 90);
    const gone = await pixelAt(await still(project, 0.8, 'attack-gone.png'), 160, 90);
    expect(Math.abs(rising.r - 128)).toBeLessThan(30);
    expect(peak.r).toBeGreaterThan(220);
    expect(Math.abs(falling.r - 128)).toBeLessThan(30);
    expect(gone.r).toBeLessThan(25);
  });

  it('drives opacity from the energy envelope with interpolation and a delay', async () => {
    const project = parseProject(
      baseDoc({
        tracks: [
          videoTrack('trk_v', [{ id: 'clp_red', assetId: 'ast_red', start: 0, duration: 2, in: 0 }]),
          audioTrack('trk_a', [{ id: 'clp_tone', assetId: 'ast_tone', start: 0, duration: 2, in: 0 }]),
        ],
        links: [
          {
            id: 'lnk_energy',
            target: { kind: 'clip', clipId: 'clp_red', property: 'opacity' },
            source: { kind: 'audio', clipId: 'clp_tone', feature: 'energy' },
          },
        ],
      }),
    );
    const target = { kind: 'clip' as const, clipId: 'clp_red', property: 'opacity' as const };
    expect(linkValueAt(project, target, 0.25)).toBeCloseTo(0.25, 6);
    expect(linkValueAt(project, target, 1.0)).toBeCloseTo(1, 6);
    expect(linkValueAt(project, target, 1.5)).toBeCloseTo(0.5, 6);
    const low = await pixelAt(await still(project, 0.25, 'energy-low.png'), 160, 90);
    const high = await pixelAt(await still(project, 1.0, 'energy-high.png'), 160, 90);
    const mid = await pixelAt(await still(project, 1.5, 'energy-mid.png'), 160, 90);
    expect(Math.abs(low.r - 64)).toBeLessThan(30);
    expect(high.r).toBeGreaterThan(220);
    expect(Math.abs(mid.r - 128)).toBeLessThan(30);

    const delayed = parseProject(
      baseDoc({
        tracks: [
          videoTrack('trk_v', [{ id: 'clp_red', assetId: 'ast_red', start: 0, duration: 2, in: 0 }]),
          audioTrack('trk_a', [{ id: 'clp_tone', assetId: 'ast_tone', start: 0, duration: 2, in: 0 }]),
        ],
        links: [
          {
            id: 'lnk_delay',
            target: { kind: 'clip', clipId: 'clp_red', property: 'scale' },
            source: { kind: 'audio', clipId: 'clp_tone', feature: 'beat', decay: 0.2, delay: 0.25 },
            map: { scale: 0.5, offset: 0.5 },
          },
        ],
      }),
    );
    const scale = { kind: 'clip' as const, clipId: 'clp_red', property: 'scale' as const };
    expect(linkValueAt(delayed, scale, 0.5)).toBeCloseTo(0.5, 6);
    expect(linkValueAt(delayed, scale, 0.75)).toBeCloseTo(1, 6);
    const early = await pixelAt(await still(delayed, 0.5, 'delay-early.png'), 10, 10);
    const late = await pixelAt(await still(delayed, 0.75, 'delay-late.png'), 10, 10);
    expect(isBlack(early)).toBe(true);
    expect(isRed(late)).toBe(true);
  });

  it('drives a layer group scale and opacity from audio', async () => {
    const project = parseProject(
      baseDoc({
        groups: [{ id: 'grp_rig', name: 'Rig' }],
        tracks: [
          videoTrack('trk_v', [{ id: 'clp_red', assetId: 'ast_red', start: 0, duration: 2, in: 0, groupId: 'grp_rig' }]),
          audioTrack('trk_a', [{ id: 'clp_tone', assetId: 'ast_tone', start: 0, duration: 2, in: 0 }]),
        ],
        links: [
          {
            id: 'lnk_gs',
            target: { kind: 'group', groupId: 'grp_rig', property: 'scale' },
            source: { kind: 'audio', clipId: 'clp_tone', feature: 'beat', decay: 0.2 },
            map: { scale: 0.5, offset: 0.5 },
          },
        ],
      }),
    );
    const scale = { kind: 'group' as const, groupId: 'grp_rig', property: 'scale' as const };
    expect(linkValueAt(project, scale, 0.5)).toBeCloseTo(1, 6);
    expect(linkValueAt(project, scale, 0.7)).toBeCloseTo(0.5, 6);
    const peak = await pixelAt(await still(project, 0.5, 'group-beat-peak.png'), 10, 10);
    const decayed = await pixelAt(await still(project, 0.7, 'group-beat-decay.png'), 10, 10);
    expect(isRed(peak)).toBe(true);
    expect(isBlack(decayed)).toBe(true);

    const energy = parseProject(
      baseDoc({
        groups: [{ id: 'grp_rig', name: 'Rig' }],
        tracks: [
          videoTrack('trk_v', [{ id: 'clp_red', assetId: 'ast_red', start: 0, duration: 2, in: 0, groupId: 'grp_rig' }]),
          audioTrack('trk_a', [{ id: 'clp_tone', assetId: 'ast_tone', start: 0, duration: 2, in: 0 }]),
        ],
        links: [
          {
            id: 'lnk_ge',
            target: { kind: 'group', groupId: 'grp_rig', property: 'opacity' },
            source: { kind: 'audio', clipId: 'clp_tone', feature: 'energy' },
          },
        ],
      }),
    );
    const opacity = { kind: 'group' as const, groupId: 'grp_rig', property: 'opacity' as const };
    expect(linkValueAt(energy, opacity, 0.25)).toBeCloseTo(0.25, 6);
    expect(linkValueAt(energy, opacity, 1.0)).toBeCloseTo(1, 6);
    const low = await pixelAt(await still(energy, 0.25, 'group-energy-low.png'), 160, 90);
    const high = await pixelAt(await still(energy, 1.0, 'group-energy-high.png'), 160, 90);
    expect(Math.abs(low.r - 64)).toBeLessThan(30);
    expect(high.r).toBeGreaterThan(220);
  });

  it('inlines only the energy samples a windowed graph can reach', () => {
    /* A full-song envelope (2000 samples at 0.1 s = 200 s) linked to a 2 s clip: the opacity
       geq must carry only the handful of samples the graph span can reach, not the whole song. */
    const values = Array.from({ length: 2000 }, (_unused, index) => (index % 10) / 10);
    const project = parseProject(
      baseDoc({
        audio: [{ ...analysis, energy: { start: 0, hop: 0.1, values } }],
        tracks: [
          videoTrack('trk_v', [{ id: 'clp_red', assetId: 'ast_red', start: 0, duration: 2, in: 0 }]),
          audioTrack('trk_a', [{ id: 'clp_tone', assetId: 'ast_tone', start: 0, duration: 2, in: 0 }]),
        ],
        links: [
          {
            id: 'lnk_energy',
            target: { kind: 'clip', clipId: 'clp_red', property: 'opacity' },
            source: { kind: 'audio', clipId: 'clp_tone', feature: 'energy' },
          },
        ],
      }),
    );
    const geqOf = (graph: ReturnType<typeof compile>): string => {
      const segment = graph.filterComplex.split(';').find((part) => part.includes("a='alpha(X,Y)*("));
      expect(segment).toBeDefined();
      return segment!;
    };
    const windowed = geqOf(compile(project, { projectDir: dir, includeAudio: false, window: { start: 1.0, duration: 0.1 } }));
    /* The window at 1.0-1.1 s reads envelope samples 10 and 11 only: a short expression. */
    expect(windowed.length).toBeLessThan(700);
    expect(windowed).toContain('min(max(');
    const full = geqOf(compile(project, { projectDir: dir, includeAudio: false }));
    /* The whole 2 s film reaches 21 samples, still far from the 2000-sample song. */
    expect(full.length).toBeLessThan(1600);
  });

  it('drives a clip volume from the energy envelope', async () => {
    const project = parseProject(
      baseDoc({
        tracks: [audioTrack('trk_a', [{ id: 'clp_tone', assetId: 'ast_tone', start: 0, duration: 2, in: 0 }])],
        links: [
          {
            id: 'lnk_vol',
            target: { kind: 'clip', clipId: 'clp_tone', property: 'volume' },
            source: { kind: 'audio', clipId: 'clp_tone', feature: 'energy' },
          },
        ],
      }),
    );
    const graph = compile(project, { projectDir: dir, audioOnly: true });
    expect(graph.filterComplex).toContain("volume=volume='");
    expect(graph.filterComplex).toContain(':eval=frame');
    await run(paths.ffmpeg, [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      ...graph.inputs,
      '-filter_complex',
      graph.filterComplex,
      ...graph.maps,
      '-c:a',
      'pcm_s16le',
      join(dir, 'audio-volume.wav'),
    ]);
    const quiet = await meanDb('audio-volume.wav', 0.05, 0.15);
    const loud = await meanDb('audio-volume.wav', 0.95, 1.05);
    /* Energy 0.1 at 0.1 s vs 1.0 at 1.0 s -> about 20 dB louder. */
    expect(loud - quiet).toBeGreaterThan(14);
  });
});
