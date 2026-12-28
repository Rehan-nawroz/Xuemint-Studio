import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, type Project, type Track } from '@xuemint/schema';
import { compile, compressorChain, multibandSegments, resolveFfmpeg, reverbChain, type FfmpegPaths } from '../src/index.js';

function run(bin: string, args: string[]): Promise<{ stdout: Buffer; stderr: Buffer }> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 32 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve({ stdout, stderr });
    });
  });
}

const BASE = {
  schemaVersion: 3,
  id: 'prj_audiofx',
  name: 'Audio FX',
  width: 64,
  height: 36,
  fps: 10,
  background: '#000000',
  revision: 0,
  updatedAt: '2026-01-01T00:00:00.000Z',
};

function audioProject(assets: string[], tracks: Track[], durations: Record<string, number>): Project {
  return parseProject({
    ...BASE,
    assets: [...new Set(assets)].map((id) => ({ id, kind: 'audio' as const, path: `assets/${id}.wav`, duration: durations[id] ?? 3, width: null, height: null })),
    tracks,
  });
}

function audioTrack(id: string, clips: Array<{ id: string; asset: string; start: number; duration: number; [key: string]: unknown }>): Track {
  return {
    id,
    kind: 'audio',
    clips: clips.map(({ asset, ...rest }) => ({ ...rest, assetId: asset, in: 0 })),
  };
}

let paths: FfmpegPaths;
let dir: string;

async function source(name: string, args: string[]): Promise<void> {
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...args, '-c:a', 'pcm_s16le', join(dir, 'assets', `${name}.wav`)]);
}

async function renderAudio(project: Project, out: string, master?: Parameters<typeof compile>[1]['master']): Promise<string> {
  const graph = compile(project, { projectDir: dir, audioOnly: true, ...(master === undefined ? {} : { master }) });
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
    join(dir, out),
  ]);
  return graph.filterComplex;
}

async function meanDb(file: string, start: number, end: number): Promise<number> {
  const { stderr } = await run(paths.ffmpeg, ['-hide_banner', '-i', join(dir, file), '-af', `atrim=${start}:${end},volumedetect`, '-f', 'null', '-']);
  const match = stderr.toString('utf8').match(/mean_volume:\s*(-?[\d.]+) dB/);
  if (!match) throw new Error(`no mean_volume in ${stderr.toString('utf8').slice(-500)}`);
  return Number(match[1]);
}

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-audiofx-'));
  await mkdir(join(dir, 'assets'), { recursive: true });
  /* 0.2 s of 440 Hz then 1.8 s of silence: the reverb tail rings into the silence. */
  await source('ast_burst', ['-f', 'lavfi', '-i', 'sine=frequency=440:r=48000:d=0.2', '-af', 'apad=pad_dur=1.8,volume=0.5', '-ac', '2']);
  await source('ast_low', ['-f', 'lavfi', '-i', 'sine=frequency=100:r=48000:d=1.5', '-ac', '2', '-af', 'volume=4']);
  await source('ast_mid', ['-f', 'lavfi', '-i', 'sine=frequency=1000:r=48000:d=1.5', '-ac', '2', '-af', 'volume=4']);
  await source('ast_loud', ['-f', 'lavfi', '-i', 'sine=frequency=440:r=48000:d=1.5', '-ac', '2', '-af', 'volume=4']);
}, 120_000);

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('A18 audio FX graph shapes', () => {
  it('leaves neutral sounds on the legacy chain', () => {
    const project = audioProject(['ast_loud'], [audioTrack('trk_a', [{ id: 'clp_m', asset: 'ast_loud', start: 0, duration: 1.5, volume: 0.5 }])], { ast_loud: 1.5 });
    const graph = compile(project, { projectDir: dir, audioOnly: true }).filterComplex;
    expect(graph).toContain('[0:a]atrim=start=0:end=1.5,asetpts=PTS-STARTPTS,volume=0.5,adelay=0|0[a0]');
    expect(graph).not.toContain('aecho');
    expect(graph).not.toContain('acompressor');
    expect(graph).not.toContain('acrossover');
    expect(reverbChain(null)).toBe('');
    expect(reverbChain({ send: 0, decay: 2, predelay: 10 })).toBe('');
    expect(compressorChain(null)).toBe('');
    expect(compressorChain({ threshold: -18, ratio: 1, makeup: 0 })).toBe('');
  });

  it('builds the reverb taps, the compressor and the multiband bands', () => {
    const reverb = reverbChain({ send: 0.5, decay: 2, predelay: 20 });
    expect(reverb).toMatch(/^aecho=in_gain=1:out_gain=1:delays=\d+\|\d+\|\d+\|\d+:decays=[\d.]+\|[\d.]+\|[\d.]+\|[\d.]+$/);
    const delays = reverb.match(/delays=([^:]+)/)![1]!.split('|').map(Number);
    const decays = reverb.match(/decays=(.+)$/)![1]!.split('|').map(Number);
    expect(delays).toEqual([520, 1020, 1520, 2020]);
    expect(decays[0]).toBeGreaterThan(decays[3]!);
    expect(decays.every((value) => value > 0 && value <= 0.95)).toBe(true);
    const louder = reverbChain({ send: 0.9, decay: 2, predelay: 20 }).match(/decays=(.+)$/)![1]!.split('|').map(Number);
    expect(louder[0]).toBeGreaterThan(decays[0]!);

    const comp = compressorChain({ threshold: -18, ratio: 4, attack: 20, release: 250, makeup: 6 });
    expect(comp).toContain('acompressor=threshold=0.125893');
    expect(comp).toContain('ratio=4');
    expect(comp).toContain('attack=20');
    expect(comp).toContain('release=250');
    expect(comp).toContain('makeup=1.995262');
    expect(comp).toContain('detection=rms');

    const mb = multibandSegments(0, '[0:a]volume=1', {
      lowHz: 200,
      highHz: 4000,
      low: { threshold: -18, ratio: 4, makeup: 0 },
      mid: { threshold: -18, ratio: 1, makeup: 0 },
      high: { threshold: -18, ratio: 3, makeup: 0 },
    });
    expect(mb.label).toBe('[amb0]');
    expect(mb.segments[0]).toBe('[0:a]volume=1,acrossover=split=200 4000:order=4th[mb0_0][mb0_1][mb0_2]');
    expect(mb.segments[1]).toContain('[mb0_0]acompressor=threshold=0.125893:ratio=4');
    expect(mb.segments[2]).toBe('[mb0_1]anull[mbc0_1]');
    expect(mb.segments[3]).toContain('[mb0_2]acompressor=threshold=0.125893:ratio=3');
    expect(mb.segments[4]).toBe('[mbc0_0][mbc0_1][mbc0_2]amix=inputs=3:normalize=0[amb0]');
  });

  it('places reverb and compressor after the pre chain and multiband between them', () => {
    const project = audioProject(
      ['ast_loud'],
      [
        audioTrack('trk_a', [
          {
            id: 'clp_m',
            asset: 'ast_loud',
            start: 0,
            duration: 1.5,
            volume: 0.5,
            eq: { low: 6, lowHz: 100 },
            reverb: { send: 0.5, decay: 1.5, predelay: 10 },
            compressor: { threshold: -18, ratio: 4, attack: 20, release: 250, makeup: 0 },
          },
        ]),
      ],
      { ast_loud: 1.5 },
    );
    const graph = compile(project, { projectDir: dir, audioOnly: true }).filterComplex;
    expect(graph).toMatch(/\[0:a\]atrim=start=0:end=1\.5,asetpts=PTS-STARTPTS,volume=0\.5,bass=g=6:f=100,aecho=in_gain=1:out_gain=1:delays=.*,acompressor=threshold=0\.125893:ratio=4.*,adelay=0\|0\[a0\]/);

    const multi = audioProject(
      ['ast_loud'],
      [
        audioTrack('trk_a', [
          {
            id: 'clp_m',
            asset: 'ast_loud',
            start: 0,
            duration: 1.5,
            volume: 0.5,
            multiband: { lowHz: 200, highHz: 4000, low: { ratio: 4 }, mid: { ratio: 1 }, high: { ratio: 3 } },
            compressor: { threshold: -18, ratio: 4, attack: 20, release: 250, makeup: 0 },
          },
        ]),
      ],
      { ast_loud: 1.5 },
    );
    const multiGraph = compile(multi, { projectDir: dir, audioOnly: true }).filterComplex;
    expect(multiGraph).toContain('[0:a]atrim=start=0:end=1.5,asetpts=PTS-STARTPTS,volume=0.5,acrossover=split=200 4000:order=4th[mb0_0][mb0_1][mb0_2]');
    expect(multiGraph).toContain('[mbc0_0][mbc0_1][mbc0_2]amix=inputs=3:normalize=0[amb0]');
    expect(multiGraph).toMatch(/\[amb0\]acompressor=threshold=0\.125893:ratio=4.*,adelay=0\|0\[a0\]/);
  });

  it('puts the master-bus compressor on the mix before the gain and limiter', () => {
    const project = audioProject(['ast_loud'], [audioTrack('trk_a', [{ id: 'clp_m', asset: 'ast_loud', start: 0, duration: 1.5, volume: 0.5 }])], { ast_loud: 1.5 });
    const graph = compile(project, {
      projectDir: dir,
      audioOnly: true,
      master: { gainDb: 0, ceiling: null, compressor: { threshold: -18, ratio: 4, attack: 20, release: 250, makeup: 0 } },
    }).filterComplex;
    expect(graph).toMatch(/\[aout\]acompressor=threshold=0\.125893:ratio=4.*\[amaster\]/);
    const neutral = compile(project, {
      projectDir: dir,
      audioOnly: true,
      master: { gainDb: 0, ceiling: null, compressor: { threshold: -18, ratio: 1, attack: 20, release: 250, makeup: 0 } },
    }).filterComplex;
    expect(neutral).not.toContain('acompressor');
  });
});

describe('A18 audio FX with real ffmpeg', () => {
  it('adds a reverb tail after a short burst that the dry sound does not have', async () => {
    const dry = audioProject(['ast_burst'], [audioTrack('trk_a', [{ id: 'clp_b', asset: 'ast_burst', start: 0, duration: 2, volume: 1 }])], { ast_burst: 2 });
    const wet = audioProject(
      ['ast_burst'],
      [audioTrack('trk_a', [{ id: 'clp_b', asset: 'ast_burst', start: 0, duration: 2, volume: 1, reverb: { send: 0.6, decay: 1.2, predelay: 20 } }])],
      { ast_burst: 2 },
    );
    await renderAudio(dry, 'dry.wav');
    await renderAudio(wet, 'wet.wav');
    const dryTail = await meanDb('dry.wav', 0.5, 1.5);
    const wetTail = await meanDb('wet.wav', 0.5, 1.5);
    expect(dryTail).toBeLessThan(-70);
    expect(wetTail).toBeGreaterThan(-55);
    expect(wetTail - dryTail).toBeGreaterThan(20);
  }, 60_000);

  it('compresses a loud tone and lifts it back with makeup gain', async () => {
    const plain = audioProject(['ast_loud'], [audioTrack('trk_a', [{ id: 'clp_l', asset: 'ast_loud', start: 0, duration: 1.5, volume: 1 }])], { ast_loud: 1.5 });
    const compressed = audioProject(
      ['ast_loud'],
      [audioTrack('trk_a', [{ id: 'clp_l', asset: 'ast_loud', start: 0, duration: 1.5, volume: 1, compressor: { threshold: -18, ratio: 4, attack: 5, release: 100, makeup: 0 } }])],
      { ast_loud: 1.5 },
    );
    const lifted = audioProject(
      ['ast_loud'],
      [audioTrack('trk_a', [{ id: 'clp_l', asset: 'ast_loud', start: 0, duration: 1.5, volume: 1, compressor: { threshold: -18, ratio: 4, attack: 5, release: 100, makeup: 6 } }])],
      { ast_loud: 1.5 },
    );
    await renderAudio(plain, 'plain.wav');
    await renderAudio(compressed, 'comp.wav');
    await renderAudio(lifted, 'lifted.wav');
    const plainDb = await meanDb('plain.wav', 0.3, 1.4);
    const compDb = await meanDb('comp.wav', 0.3, 1.4);
    const liftedDb = await meanDb('lifted.wav', 0.3, 1.4);
    expect(plainDb - compDb).toBeGreaterThan(3);
    expect(liftedDb - compDb).toBeGreaterThan(4);
    expect(liftedDb - compDb).toBeLessThan(8);
  }, 60_000);

  it('compresses only the band whose ratio is above 1', async () => {
    const multiband = { lowHz: 200, highHz: 4000, low: { threshold: -18, ratio: 4, makeup: 0 }, mid: { threshold: -18, ratio: 1, makeup: 0 }, high: { threshold: -18, ratio: 1, makeup: 0 } };
    const neutral = { lowHz: 200, highHz: 4000, low: { threshold: -18, ratio: 1, makeup: 0 }, mid: { threshold: -18, ratio: 1, makeup: 0 }, high: { threshold: -18, ratio: 1, makeup: 0 } };
    const lowNeutral = audioProject(['ast_low'], [audioTrack('trk_a', [{ id: 'clp_l', asset: 'ast_low', start: 0, duration: 1.5, volume: 1, multiband: neutral }])], { ast_low: 1.5 });
    const lowComp = audioProject(['ast_low'], [audioTrack('trk_a', [{ id: 'clp_l', asset: 'ast_low', start: 0, duration: 1.5, volume: 1, multiband }])], { ast_low: 1.5 });
    const midNeutral = audioProject(['ast_mid'], [audioTrack('trk_a', [{ id: 'clp_m', asset: 'ast_mid', start: 0, duration: 1.5, volume: 1, multiband: neutral }])], { ast_mid: 1.5 });
    const midComp = audioProject(['ast_mid'], [audioTrack('trk_a', [{ id: 'clp_m', asset: 'ast_mid', start: 0, duration: 1.5, volume: 1, multiband }])], { ast_mid: 1.5 });
    await renderAudio(lowNeutral, 'low-neutral.wav');
    await renderAudio(lowComp, 'low-comp.wav');
    await renderAudio(midNeutral, 'mid-neutral.wav');
    await renderAudio(midComp, 'mid-comp.wav');
    const lowDrop = (await meanDb('low-neutral.wav', 0.3, 1.4)) - (await meanDb('low-comp.wav', 0.3, 1.4));
    const midDrop = (await meanDb('mid-neutral.wav', 0.3, 1.4)) - (await meanDb('mid-comp.wav', 0.3, 1.4));
    expect(lowDrop).toBeGreaterThan(1.5);
    expect(Math.abs(midDrop)).toBeLessThan(0.5);
  }, 90_000);

  it('compresses the whole mix on the master bus', async () => {
    const project = audioProject(['ast_loud'], [audioTrack('trk_a', [{ id: 'clp_l', asset: 'ast_loud', start: 0, duration: 1.5, volume: 1 }])], { ast_loud: 1.5 });
    await renderAudio(project, 'master-plain.wav', { gainDb: 0, ceiling: null });
    await renderAudio(project, 'master-comp.wav', { gainDb: 0, ceiling: null, compressor: { threshold: -18, ratio: 4, attack: 5, release: 100, makeup: 0 } });
    const plainDb = await meanDb('master-plain.wav', 0.3, 1.4);
    const compDb = await meanDb('master-comp.wav', 0.3, 1.4);
    expect(plainDb - compDb).toBeGreaterThan(3);
  }, 60_000);
});
