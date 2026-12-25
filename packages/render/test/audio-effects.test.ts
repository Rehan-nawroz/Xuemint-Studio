import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, type Project, type Track } from '@xuemint/schema';
import { audioEqChain, compile, pitchChain, resolveFfmpeg, type FfmpegPaths } from '../src/index.js';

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
  id: 'prj_audio01',
  name: 'Audio',
  width: 64,
  height: 36,
  fps: 10,
  background: '#000000',
  revision: 0,
  updatedAt: '2026-01-01T00:00:00.000Z',
};

function audioAsset(id: string, duration: number) {
  return { id, kind: 'audio' as const, path: `assets/${id}.wav`, duration, width: null, height: null };
}

function audioProject(assets: string[], tracks: Track[], durations: Record<string, number>): Project {
  const unique = [...new Set(assets)];
  return parseProject({
    ...BASE,
    assets: unique.map((id) => audioAsset(id, durations[id] ?? 3)),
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

/** Mean volume (dB) of a window after optional extra filters. */
async function meanDb(file: string, filters: string, start?: number, end?: number): Promise<number> {
  const chain = [start !== undefined ? `atrim=${start}:${end}` : null, filters, 'volumedetect']
    .filter((part): part is string => part !== null)
    .join(',');
  const { stderr } = await run(paths.ffmpeg, ['-hide_banner', '-i', join(dir, file), '-af', chain, '-f', 'null', '-']);
  const match = stderr.toString('utf8').match(/mean_volume:\s*(-?[\d.]+) dB/);
  if (!match) throw new Error(`no mean_volume in ${stderr.toString('utf8').slice(-500)}`);
  return Number(match[1]);
}

async function durationOf(file: string): Promise<number> {
  const { stdout } = await run(paths.ffprobe, [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'default=nw=1:nk=1',
    join(dir, file),
  ]);
  return Number(stdout.toString('utf8').trim());
}

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-audio-'));
  await mkdir(join(dir, 'assets'), { recursive: true });
  await source('ast_low', ['-f', 'lavfi', '-i', 'sine=frequency=60:r=48000:d=1.2', '-ac', '2', '-af', 'volume=0.3']);
  await source('ast_mid', ['-f', 'lavfi', '-i', 'sine=frequency=1000:r=48000:d=1.2', '-ac', '2', '-af', 'volume=0.3']);
  await source('ast_high', ['-f', 'lavfi', '-i', 'sine=frequency=10000:r=48000:d=1.2', '-ac', '2', '-af', 'volume=0.3']);
  await source('ast_tone', ['-f', 'lavfi', '-i', 'sine=frequency=440:r=48000:d=3', '-ac', '2', '-af', 'volume=0.5']);
  await source('ast_music', ['-f', 'lavfi', '-i', 'sine=frequency=440:r=48000:d=3', '-ac', '2', '-af', 'volume=0.5']);
  await source('ast_voice', ['-f', 'lavfi', '-i', 'sine=frequency=1000:r=48000:d=1', '-ac', '1', '-af', 'volume=1.5']);
}, 120_000);

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('audio graph shapes', () => {
  it('leaves neutral sounds on the legacy chain', () => {
    const project = audioProject(['ast_music'], [audioTrack('trk_a', [{ id: 'clp_m', asset: 'ast_music', start: 0, duration: 2, volume: 0.5 }])], { ast_music: 3 });
    const graph = compile(project, { projectDir: dir, audioOnly: true }).filterComplex;
    expect(graph).toContain('[0:a]atrim=start=0:end=2,asetpts=PTS-STARTPTS,volume=0.5,adelay=0|0[a0]');
    expect(graph).not.toContain('bass=');
    expect(graph).not.toContain('asetrate=');
    expect(graph).not.toContain('sidechaincompress');
  });

  it('builds only the non-zero EQ bands and the pitch chain', () => {
    expect(audioEqChain({ low: 0, mid: 0, high: 0, lowHz: 120, midHz: 1000, highHz: 6000 })).toBe('');
    expect(audioEqChain({ low: 6, mid: 0, high: 0, lowHz: 80, midHz: 1000, highHz: 6000 })).toBe('bass=g=6:f=80');
    expect(audioEqChain({ low: 0, mid: -4, high: 0, lowHz: 120, midHz: 1200, highHz: 6000 })).toBe('equalizer=f=1200:t=q:w=1:g=-4');
    expect(audioEqChain({ low: 0, mid: 0, high: 3, lowHz: 120, midHz: 1000, highHz: 8000 })).toBe('treble=g=3:f=8000');
    expect(audioEqChain({ low: -3, mid: 2, high: 4, lowHz: 100, midHz: 900, highHz: 5000 })).toBe(
      'bass=g=-3:f=100,equalizer=f=900:t=q:w=1:g=2,treble=g=4:f=5000',
    );
    expect(pitchChain(0)).toBe('');
    expect(pitchChain(12)).toBe('aresample=48000,asetrate=96000,aresample=48000,atempo=0.5');
    expect(pitchChain(-12)).toBe('aresample=48000,asetrate=24000,aresample=48000,atempo=2');
    expect(pitchChain(7)).toBe('aresample=48000,asetrate=71919,aresample=48000,atempo=0.667418');

    const project = audioProject(
      ['ast_music'],
      [
        audioTrack('trk_a', [
          { id: 'clp_m', asset: 'ast_music', start: 0, duration: 2, volume: 0.5, eq: { low: 6, high: -3, lowHz: 100 }, pitch: 7 },
        ]),
      ],
      { ast_music: 3 },
    );
    const graph = compile(project, { projectDir: dir, audioOnly: true }).filterComplex;
    expect(graph).toContain(
      'volume=0.5,bass=g=6:f=100,treble=g=-3:f=6000,aresample=48000,asetrate=71919,aresample=48000,atempo=0.667418,adelay=0|0[a0]',
    );
  });

  it('turns volume keyframes into a frame-evaluated volume expression', () => {
    const project = audioProject(
      ['ast_tone'],
      [
        audioTrack('trk_a', [
          {
            id: 'clp_t',
            asset: 'ast_tone',
            start: 0,
            duration: 2,
            volume: 0.25,
            keyframes: { volume: [{ at: 0, value: 0.1 }, { at: 1, value: 0.9 }] },
          },
        ]),
      ],
      { ast_tone: 3 },
    );
    const graph = compile(project, { projectDir: dir, audioOnly: true }).filterComplex;
    expect(graph).toContain(
      "volume=volume='if(lt(min(max(t-0,0),2),0),0.1,if(lt(min(max(t-0,0),2),1),0.1+0.8*((min(max(t-0,0),2)-0)/1),0.9))':eval=frame",
    );
    expect(graph).not.toContain('volume=0.25');
  });

  it('switches long volume curves to a shallow gated sum ffmpeg can evaluate', () => {
    const keys = Array.from({ length: 121 }, (_, i) => {
      const at = Math.round(i * 0.02 * 1000) / 1000;
      const value = at <= 0.6 ? 0.1 : at <= 1.2 ? 0.1 + 0.9 * ((at - 0.6) / 0.6) : at <= 1.8 ? 1 : Math.max(0.2, 1 - 0.8 * ((at - 1.8) / 0.6));
      return { at, value: Math.round(value * 1000) / 1000 };
    });
    const project = audioProject(
      ['ast_tone'],
      [audioTrack('trk_a', [{ id: 'clp_t', asset: 'ast_tone', start: 0, duration: 2.4, volume: 0.25, keyframes: { volume: keys } }])],
      { ast_tone: 3 },
    );
    const graph = compile(project, { projectDir: dir, audioOnly: true }).filterComplex;
    expect(graph).not.toContain('if(lt(min(max');
    expect(graph).toContain('*gte(min(max(t-0,0),2.4),');
    expect(graph).toContain('*lt(min(max(t-0,0),2.4),');
  });

  it('keeps a muted-base video clip in the sound graph when a volume key lifts it', () => {
    const project = parseProject({
      ...BASE,
      assets: [{ id: 'ast_v', kind: 'video', path: 'assets/ast_v.mp4', duration: 3, width: 64, height: 36, hasAudio: true }],
      tracks: [
        {
          id: 'trk_v',
          kind: 'video',
          clips: [
            { id: 'clp_silent', assetId: 'ast_v', start: 0, duration: 2, volume: 0 },
            { id: 'clp_keyed', assetId: 'ast_v', start: 0, duration: 2, volume: 0, keyframes: { volume: [{ at: 0, value: 0.5 }] } },
          ],
        },
      ],
    });
    /* Give each clip its own track so the graph has a separate audio bus for each one. */
    const doubled = {
      ...project,
      tracks: [
        { ...project.tracks[0]!, clips: [project.tracks[0]!.clips[0]!] },
        { ...project.tracks[0]!, id: 'trk_v2', clips: [project.tracks[0]!.clips[1]!] },
      ],
    };
    const graph = compile(doubled, { projectDir: dir, audioOnly: true }).filterComplex;
    expect(graph).toContain('[a0]');
    expect(graph).not.toContain('volume=0');
    expect(graph).toContain("volume=volume='0.5':eval=frame");
  });

  it('ducks a sound under another track through a key bus and sidechain compressor', () => {
    const project = audioProject(
      ['ast_music', 'ast_voice'],
      [
        audioTrack('trk_music', [{ id: 'clp_m', asset: 'ast_music', start: 0, duration: 3, volume: 0.5, duck: { by: 'trk_voice' } }]),
        audioTrack('trk_voice', [{ id: 'clp_v', asset: 'ast_voice', start: 1, duration: 1, volume: 1 }]),
      ],
      { ast_music: 3, ast_voice: 1 },
    );
    const graph = compile(project, { projectDir: dir, audioOnly: true }).filterComplex;
    expect(graph).toContain('[a1]asplit=2[am1][ks1]');
    /* The leading silence anchors the key bus to the mix clock, so delayed keys duck deterministically. */
    expect(graph).toContain(
      '[ks1]aformat=sample_rates=48000:channel_layouts=stereo,aresample=48000:async=1:first_pts=0,apad=whole_dur=3,atrim=end=3[kbus0]',
    );
    expect(graph).toContain('[a0]aformat=sample_rates=48000:channel_layouts=stereo[dm0]');
    expect(graph).toContain(
      '[dm0][kbus0]sidechaincompress=threshold=0.031623:ratio=2.5:attack=15:release=250:detection=rms[ad0]',
    );
    expect(graph).toContain('[ad0][am1]amix=inputs=2:normalize=0:duration=longest[amix]');
  });

  it('fans a shared key and shared targets out with asplit, and skips dead triggers', () => {
    const tracks: Track[] = [
      audioTrack('trk_m1', [{ id: 'clp_m1', asset: 'ast_music', start: 0, duration: 3, duck: { by: 'trk_voice', amount: 8 } }]),
      audioTrack('trk_m2', [{ id: 'clp_m2', asset: 'ast_music', start: 0, duration: 3, duck: { by: 'trk_voice', amount: 8 } }]),
      audioTrack('trk_voice', [{ id: 'clp_v', asset: 'ast_voice', start: 0, duration: 1 }]),
    ];
    const project = audioProject(['ast_music', 'ast_voice'], tracks, { ast_music: 3, ast_voice: 1 });
    const graph = compile(project, { projectDir: dir, audioOnly: true }).filterComplex;
    expect(graph).toContain('[kbus0]asplit=2[kbus0_0][kbus0_1]');
    expect(graph).toContain('[dm0][kbus0_0]sidechaincompress=');
    expect(graph).toContain('[dm1][kbus0_1]sidechaincompress=');

    /* A muted trigger track makes no key, so the bed plays unducked. */
    const muted = {
      ...project,
      tracks: project.tracks.map((track) => (track.id === 'trk_voice' ? { ...track, muted: true } : track)),
    };
    const quiet = compile(muted, { projectDir: dir, audioOnly: true }).filterComplex;
    expect(quiet).not.toContain('sidechaincompress');
    expect(quiet).not.toContain('asplit');
    expect(quiet).toContain('[a0][a1]amix');
  });
});

describe('rendered audio effects (real ffmpeg)', () => {
  it('boosts and cuts the three EQ bands by about the requested dB', async () => {
    const base = { low: 0, mid: 0, high: 0, lowHz: 120, midHz: 1000, highHz: 6000 };
    const render = async (asset: string, eq: Partial<typeof base>, out: string) => {
      const project = audioProject([asset], [audioTrack('trk_a', [{ id: 'clp_m', asset, start: 0, duration: 1.2, volume: 1, eq }])], {
        [asset]: 1.2,
      });
      await renderAudio(project, out);
      return meanDb(out, 'anull');
    };
    const lowRaw = await render('ast_low', base, 'low-raw.wav');
    const lowUp = await render('ast_low', { low: 12 }, 'low-up.wav');
    expect(lowUp - lowRaw).toBeGreaterThan(10);
    expect(lowUp - lowRaw).toBeLessThan(13.5);
    const midRaw = await render('ast_mid', base, 'mid-raw.wav');
    const midDown = await render('ast_mid', { mid: -12 }, 'mid-down.wav');
    expect(midDown - midRaw).toBeLessThan(-10);
    expect(midDown - midRaw).toBeGreaterThan(-13.5);
    const highRaw = await render('ast_high', base, 'high-raw.wav');
    const highUp = await render('ast_high', { high: 9 }, 'high-up.wav');
    expect(highUp - highRaw).toBeGreaterThan(7);
    expect(highUp - highRaw).toBeLessThan(10.5);
  }, 60_000);

  it('shifts pitch by an octave without changing the clip length', async () => {
    const project = audioProject(
      ['ast_tone'],
      [audioTrack('trk_a', [{ id: 'clp_t', asset: 'ast_tone', start: 0, duration: 1.2, volume: 1, pitch: 12 }])],
      { ast_tone: 3 },
    );
    await renderAudio(project, 'pitch.wav');
    expect(Math.abs((await durationOf('pitch.wav')) - 1.2)).toBeLessThan(0.05);
    const near880 = await meanDb('pitch.wav', 'bandpass=f=880:width_type=h:w=40');
    const near440 = await meanDb('pitch.wav', 'bandpass=f=440:width_type=h:w=40');
    expect(near880).toBeGreaterThan(-36);
    expect(near440).toBeLessThan(near880 - 20);
  }, 60_000);

  it('rides the volume along the keyframe curve', async () => {
    const project = audioProject(
      ['ast_tone'],
      [
        audioTrack('trk_a', [
          {
            id: 'clp_t',
            asset: 'ast_tone',
            start: 0,
            duration: 2.4,
            volume: 1,
            keyframes: { volume: [{ at: 0, value: 0 }, { at: 2.4, value: 1 }] },
          },
        ]),
      ],
      { ast_tone: 3 },
    );
    await renderAudio(project, 'volume-ramp.wav');
    const early = await meanDb('volume-ramp.wav', 'anull', 0, 0.3);
    const late = await meanDb('volume-ramp.wav', 'anull', 2, 2.3);
    const linear = await meanDb('volume-ramp.wav', 'anull', 1.0, 1.4);
    expect(late - early).toBeGreaterThan(18);
    expect(late).toBeGreaterThan(linear);
    /* The mid window sits halfway up the ramp: ~6 dB under the end. */
    expect(late - linear).toBeGreaterThan(3);
    expect(late - linear).toBeLessThan(10);
  }, 60_000);

  it('renders a 121-key volume curve through real ffmpeg', async () => {
    const keys = Array.from({ length: 121 }, (_, i) => {
      const at = Math.round(i * 0.02 * 1000) / 1000;
      const value = at <= 0.6 ? 0.1 : at <= 1.2 ? 0.1 + 0.9 * ((at - 0.6) / 0.6) : at <= 1.8 ? 1 : Math.max(0.2, 1 - 0.8 * ((at - 1.8) / 0.6));
      return { at, value: Math.round(value * 1000) / 1000 };
    });
    const project = audioProject(
      ['ast_tone'],
      [audioTrack('trk_a', [{ id: 'clp_t', asset: 'ast_tone', start: 0, duration: 2.4, volume: 0.25, keyframes: { volume: keys } }])],
      { ast_tone: 3 },
    );
    await renderAudio(project, 'volume-long.wav');
    const quiet = await meanDb('volume-long.wav', 'anull', 0.1, 0.4);
    const loud = await meanDb('volume-long.wav', 'anull', 1.3, 1.6);
    const falling = await meanDb('volume-long.wav', 'anull', 2.0, 2.2);
    expect(loud - quiet).toBeGreaterThan(17);
    expect(loud).toBeGreaterThan(falling + 2);
    expect(falling).toBeGreaterThan(quiet + 5);
  }, 60_000);

  it('ducks the bed only while the key track speaks, leaving the key untouched', async () => {
    const tracks = (duck: boolean): Track[] => [
      audioTrack('trk_music', [
        {
          id: 'clp_m',
          asset: 'ast_music',
          start: 0,
          duration: 3,
          volume: 0.8,
          ...(duck ? { duck: { by: 'trk_voice', amount: 12, threshold: -40 } } : {}),
        },
      ]),
      audioTrack('trk_voice', [{ id: 'clp_v', asset: 'ast_voice', start: 1, duration: 1, volume: 1 }]),
    ];
    const plain = audioProject(['ast_music', 'ast_voice'], tracks(false), { ast_music: 3, ast_voice: 1 });
    const ducked = audioProject(['ast_music', 'ast_voice'], tracks(true), { ast_music: 3, ast_voice: 1 });
    const bedOnly = audioProject(
      ['ast_music'],
      [audioTrack('trk_music', [{ id: 'clp_m', asset: 'ast_music', start: 0, duration: 3, volume: 0.8 }])],
      { ast_music: 3 },
    );
    await renderAudio(plain, 'duck-plain.wav');
    await renderAudio(ducked, 'duck-on.wav');
    await renderAudio(bedOnly, 'bed-only.wav');

    /* Narrow bands isolate the 440 Hz bed and the 1000 Hz key. */
    const bed = 'bandpass=f=440:width_type=h:w=30';
    const voice = 'bandpass=f=1000:width_type=h:w=40';
    const musicPre = await meanDb('duck-on.wav', bed, 0.2, 0.8);
    const soloPre = await meanDb('bed-only.wav', bed, 0.2, 0.8);
    const musicDuring = await meanDb('duck-on.wav', bed, 1.3, 1.8);
    const soloDuring = await meanDb('bed-only.wav', bed, 1.3, 1.8);
    expect(Math.abs(musicPre - soloPre)).toBeLessThan(1);
    const drop = musicDuring - musicPre;
    expect(drop).toBeLessThan(-8);
    expect(drop).toBeGreaterThan(-18);
    /* The untouched bed keeps its full level through the key window. */
    expect(Math.abs(soloDuring - soloPre)).toBeLessThan(1);

    /* Both mixes share the same mono-to-stereo upmix, so the key track's own level must not move. */
    const voicePlain = await meanDb('duck-plain.wav', voice, 1.3, 1.8);
    const voiceDucked = await meanDb('duck-on.wav', voice, 1.3, 1.8);
    expect(Math.abs(voiceDucked - voicePlain)).toBeLessThan(1.5);
  }, 90_000);
});
