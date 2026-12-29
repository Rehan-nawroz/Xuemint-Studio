import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, type AudioEqBand, type Project } from '@xuemint/schema';
import { audioEqBandsChain, compile, resolveFfmpeg, type FfmpegPaths } from '../src/index.js';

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
  id: 'prj_eqbands',
  name: 'EQ bands',
  width: 64,
  height: 36,
  fps: 10,
  background: '#000000',
  revision: 0,
  updatedAt: '2026-01-01T00:00:00.000Z',
};

function toneProject(asset: string, eqBands: AudioEqBand[]): Project {
  return parseProject({
    ...BASE,
    assets: [{ id: asset, kind: 'audio', path: `assets/${asset}.wav`, duration: 1, width: null, height: null }],
    tracks: [{ id: 'trk_a', kind: 'audio', clips: [{ id: 'clp_a', assetId: asset, start: 0, duration: 1, in: 0, eqBands }] }],
  });
}

let paths: FfmpegPaths;
let dir: string;

async function renderAudio(project: Project, out: string): Promise<string> {
  const graph = compile(project, { projectDir: dir, audioOnly: true });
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

async function meanDb(file: string): Promise<number> {
  const { stderr } = await run(paths.ffmpeg, ['-hide_banner', '-i', join(dir, file), '-af', 'volumedetect', '-f', 'null', '-']);
  const match = stderr.toString('utf8').match(/mean_volume:\s*(-?[\d.]+) dB/);
  if (!match) throw new Error(`no mean_volume in ${stderr.toString('utf8').slice(-500)}`);
  return Number(match[1]);
}

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-eqbands-'));
  await mkdir(join(dir, 'assets'), { recursive: true });
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=1000:r=48000:d=1', '-c:a', 'pcm_s16le', join(dir, 'assets', 'ast_1k.wav')]);
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=200:r=48000:d=1', '-c:a', 'pcm_s16le', join(dir, 'assets', 'ast_200.wav')]);
}, 60_000);

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('parametric EQ bands on clips (audio FX chain)', () => {
  it('builds ffmpeg filters per band and skips neutral ones', () => {
    expect(audioEqBandsChain([])).toBe('');
    expect(audioEqBandsChain(null)).toBe('');
    expect(audioEqBandsChain([{ kind: 'peaking', hz: 250, gain: 0, q: 1.2 }])).toBe('');
    expect(audioEqBandsChain([{ kind: 'peaking', hz: 250, gain: -3, q: 1.2 }])).toBe('equalizer=f=250:t=q:w=1.2:g=-3');
    expect(audioEqBandsChain([{ kind: 'lowshelf', hz: 120, gain: 2, q: 1 }])).toBe('bass=g=2:f=120:t=q:w=1');
    expect(audioEqBandsChain([{ kind: 'highshelf', hz: 4000, gain: 3, q: 1 }])).toBe('treble=g=3:f=4000:t=q:w=1');
    expect(audioEqBandsChain([{ kind: 'highpass', hz: 100, gain: 0, q: 0.707 }])).toBe('highpass=f=100:poles=2');
    expect(audioEqBandsChain([{ kind: 'lowpass', hz: 6500, gain: 0, q: 0.707 }])).toBe('lowpass=f=6500:poles=2');
    expect(
      audioEqBandsChain([
        { kind: 'highpass', hz: 300, gain: 0, q: 0.707 },
        { kind: 'peaking', hz: 1200, gain: 6, q: 1.2 },
        { kind: 'peaking', hz: 3000, gain: 0, q: 1 },
        { kind: 'lowpass', hz: 3400, gain: 0, q: 0.707 },
      ]),
    ).toBe('highpass=f=300:poles=2,equalizer=f=1200:t=q:w=1.2:g=6,lowpass=f=3400:poles=2');
  });

  it('places the bands after the three-band EQ and before the pitch chain', () => {
    const project = parseProject({
      ...BASE,
      assets: [{ id: 'ast_1k', kind: 'audio', path: 'assets/ast_1k.wav', duration: 1, width: null, height: null }],
      tracks: [
        {
          id: 'trk_a',
          kind: 'audio',
          clips: [
            {
              id: 'clp_a',
              assetId: 'ast_1k',
              start: 0,
              duration: 1,
              in: 0,
              eq: { low: 0, mid: 3, high: 0, lowHz: 120, midHz: 1000, highHz: 6000 },
              eqBands: [{ kind: 'peaking', hz: 2500, gain: -4, q: 1.5 }],
            },
          ],
        },
      ],
    });
    const graph = compile(project, { projectDir: dir, audioOnly: true }).filterComplex;
    expect(graph).toContain('equalizer=f=1000:t=q:w=1:g=3,equalizer=f=2500:t=q:w=1.5:g=-4');
  });

  it('cuts the band it targets in a real render', async () => {
    const flat = await renderAudio(toneProject('ast_1k', []), 'flat.wav');
    expect(flat).not.toContain('equalizer');
    const cut = await renderAudio(toneProject('ast_1k', [{ kind: 'peaking', hz: 1000, gain: -18, q: 2 }]), 'cut.wav');
    expect(cut).toContain('equalizer=f=1000:t=q:w=2:g=-18');
    const before = await meanDb('flat.wav');
    const after = await meanDb('cut.wav');
    expect(before - after).toBeGreaterThan(12);

    const lowpass = await renderAudio(toneProject('ast_1k', [{ kind: 'lowpass', hz: 400, gain: 0, q: 0.707 }]), 'lowpass.wav');
    expect(lowpass).toContain('lowpass=f=400:poles=2');
    expect(before - (await meanDb('lowpass.wav'))).toBeGreaterThan(6);

    const highpass = await renderAudio(toneProject('ast_200', [{ kind: 'highpass', hz: 600, gain: 0, q: 0.707 }]), 'highpass.wav');
    expect(highpass).toContain('highpass=f=600:poles=2');
    const flatLow = await renderAudio(toneProject('ast_200', []), 'flat-low.wav');
    expect((await meanDb('flat-low.wav')) - (await meanDb('highpass.wav'))).toBeGreaterThan(6);
  }, 60_000);
});
