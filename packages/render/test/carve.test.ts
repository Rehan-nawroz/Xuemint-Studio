import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_CARVE,
  analyseCarveBands,
  analyseCarveDuck,
  carveClips,
  carveProfile,
  carveSummary,
  carveVolumeKeys,
  classifyAudioName,
  clipsOverlap,
  couldBeCarveBed,
  couldBeCarveSource,
  isNamedCarveBed,
  mixCarveSources,
  normalizeCarveSettings,
  resolveFfmpeg,
} from '../src/index.js';

const execFileAsync = promisify(execFile);
const RATE = 48_000;

/** A voice-like signal: 34 sines spread over 850–1180 Hz, so the 1 kHz band dominates. */
function voiceSignal(seconds = 2): Float32Array {
  const samples = new Float32Array(RATE * seconds);
  for (let hz = 850; hz <= 1180; hz += 10) {
    for (let i = 0; i < samples.length; i += 1) samples[i]! += 0.05 * Math.sin((2 * Math.PI * hz * i) / RATE);
  }
  return samples;
}

function tone(hz: number, seconds: number, amplitude: number): Float32Array {
  const samples = new Float32Array(RATE * seconds);
  for (let i = 0; i < samples.length; i += 1) samples[i] = amplitude * Math.sin((2 * Math.PI * hz * i) / RATE);
  return samples;
}

describe('voiceover carve', () => {
  let dir = '';
  let voicePath = '';
  let bedPath = '';

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'xuemint-carve-'));
    const { ffmpeg } = await resolveFfmpeg();
    voicePath = join(dir, 'voice.wav');
    bedPath = join(dir, 'bed.wav');
    await execFileAsync(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'aevalsrc=0.25*sin(2*PI*250*t)+0.2*sin(2*PI*3000*t):d=4:s=48000', voicePath]);
    await execFileAsync(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'aevalsrc=0.5*sin(2*PI*220*t):d=6:s=48000', bedPath]);
  }, 60_000);

  afterAll(async () => {
    if (dir !== '') await rm(dir, { recursive: true, force: true });
  });

  it('turns strength into the six analysis numbers and reads legacy settings back', () => {
    const gentle = carveProfile(0);
    expect(gentle).toEqual({ maxCutDb: 2, bands: 1, q: 1.1, intelligibilityBias: 0.6, duckDb: 0, headroomDb: 6 });
    const hard = carveProfile(1);
    expect(hard).toEqual({ maxCutDb: 18, bands: 6, q: 2.3, intelligibilityBias: 1, duckDb: 24, headroomDb: 18 });
    expect(carveProfile(0.25)).toEqual({ maxCutDb: 6, bands: 3, q: 1.4, intelligibilityBias: 0.7, duckDb: 6, headroomDb: 9 });
    expect(carveProfile(Number.NaN)).toEqual(carveProfile(0.5));
    expect(DEFAULT_CARVE).toEqual({ enabled: true, sources: [], strength: 0.25 });
    expect(normalizeCarveSettings(undefined)).toEqual(DEFAULT_CARVE);
    expect(normalizeCarveSettings({ strength: 0.5, sources: ['a', ''], enabled: false })).toEqual({ enabled: false, sources: ['a'], strength: 0.5 });
    expect(normalizeCarveSettings({ maxCutDb: 6 } as never).strength).toBeCloseTo(0.25, 5);
    expect(normalizeCarveSettings({ source: 'v1' } as never).sources).toEqual(['v1']);
  });

  it('classifies track names and clip overlap as hints for the carve picker', () => {
    expect(classifyAudioName('trk_1', 'narration.mp3')).toBe('voice');
    expect(classifyAudioName('voiceover-music-bed.wav')).toBe('voice');
    expect(classifyAudioName('a1', 'bgm.mp3')).toBe('music');
    expect(classifyAudioName('music_bed_loop')).toBe('music');
    expect(classifyAudioName('whoosh-3.wav')).toBe('sfx');
    expect(classifyAudioName('a1', 'clip_7')).toBe('unknown');
    expect(couldBeCarveSource('narration.wav')).toBe(true);
    expect(couldBeCarveSource('a1')).toBe(true);
    expect(couldBeCarveSource('music-bed.wav')).toBe(false);
    expect(couldBeCarveBed('music-bed.wav')).toBe(true);
    expect(couldBeCarveBed('a1')).toBe(true);
    expect(couldBeCarveBed('voice.wav')).toBe(false);
    expect(isNamedCarveBed('music.wav')).toBe(true);
    expect(isNamedCarveBed('whoosh.wav')).toBe(true);
    expect(isNamedCarveBed('a1')).toBe(false);
    expect(clipsOverlap({ start: 0, duration: 4 }, { start: 3, duration: 4 })).toBe(true);
    expect(clipsOverlap({ start: 0, duration: 2 }, { start: 2, duration: 2 })).toBe(false);
    expect(clipsOverlap({ start: 0, duration: null }, { start: 100, duration: 1 })).toBe(true);
  });

  it('mixes several voices onto the bed clock without dropping earlier audio', () => {
    const mixed = mixCarveSources(
      [
        { samples: new Float32Array([0.5, 0.5]), offsetSeconds: 0 },
        { samples: new Float32Array([0.25, 0.25]), offsetSeconds: 0.5 },
      ],
      4,
    );
    expect(Array.from(mixed.slice(0, 2))).toEqual([0.5, 0.5]);
    expect(Array.from(mixed.slice(2, 4))).toEqual([0.25, 0.25]);
    const late = mixCarveSources([{ samples: new Float32Array([0.5, 0.5]), offsetSeconds: -0.25 }], 4);
    expect(Array.from(late)).toEqual([0.5]);
    expect(mixCarveSources([], 4)).toEqual(new Float32Array(0));
  });

  it('picks the bands the voice occupies, deepest on the strongest band', () => {
    const profile = carveProfile(0.5);
    const bands = analyseCarveBands(voiceSignal(), RATE, profile);
    expect(bands.length).toBeGreaterThanOrEqual(1);
    expect(bands.length).toBeLessThanOrEqual(profile.bands);
    expect(bands.some((band) => band.freq === 1000 && band.gainDb === -10)).toBe(true);
    expect(bands.every((band) => band.gainDb <= -profile.maxCutDb / 2 && band.gainDb >= -profile.maxCutDb)).toBe(true);
    expect(bands.every((band) => band.q === profile.q)).toBe(true);
    expect(bands.map((band) => band.freq)).toEqual([...bands.map((band) => band.freq)].sort((a, b) => a - b));
    expect(analyseCarveBands(new Float32Array(0), RATE, profile)).toEqual([]);
    expect(analyseCarveBands(new Float32Array(RATE), RATE, profile)).toEqual([]);
  });

  it('measures a duck envelope that dips under the voice and recovers in the pause', () => {
    const profile = carveProfile(0.5);
    const burst = tone(440, 2, 0.5);
    for (let i = RATE; i < burst.length; i += 1) burst[i] = 0;
    const bed = tone(220, 2, 0.6);
    const duck = analyseCarveDuck(burst, bed, RATE, profile, 0);
    expect(duck.length).toBeGreaterThan(3);
    expect(duck[0]).toEqual({ t: 0, v: 0 });
    const underVoice = duck.filter((point) => point.t > 0.1 && point.t < 0.9);
    expect(underVoice.length).toBeGreaterThan(0);
    expect(underVoice.every((point) => point.v <= -1)).toBe(true);
    expect(Math.min(...duck.map((point) => point.v))).toBeGreaterThanOrEqual(-profile.duckDb);
    expect(duck.at(-1)!.v).toBe(0);
    expect(analyseCarveDuck(burst, bed, RATE, carveProfile(0), 0)).toEqual([]);

    const keys = carveVolumeKeys(duck, 2);
    expect(keys[0]!.at).toBe(0);
    expect(keys.at(-1)!.at).toBe(2);
    expect(keys.every((key) => key.value >= 0.01 && key.value <= 4)).toBe(true);
    expect(Math.min(...keys.map((key) => key.value))).toBeLessThan(0.6);
    expect(carveVolumeKeys([], 2)).toEqual([]);
    expect(carveSummary([{ freq: 250, gainDb: -6, q: 1.4 }], [{ t: 0, v: -4.5 }])).toContain('250 Hz -6.0 dB');
    expect(carveSummary([], [])).toContain('Nothing to carve');
  });

  it('analyses a voice clip against a bed clip, placing the duck on the bed clock', async () => {
    const reports = await carveClips(
      [{ id: 'clp_voice', file: voicePath, start: 1, duration: 4, in: 0, speed: 1 }],
      [{ id: 'clp_bed', file: bedPath, start: 0, duration: 6, in: 0, speed: 1 }],
      0.25,
    );
    expect(reports).toHaveLength(1);
    const report = reports[0]!;
    expect(report.clipId).toBe('clp_bed');
    expect(report.duration).toBe(6);
    expect(report.bands.length).toBeGreaterThan(0);
    expect(report.bands.every((band) => band.gainDb < 0)).toBe(true);
    expect(report.duck[0]!.t).toBe(1);
    expect(Math.min(...report.duck.map((point) => point.v))).toBeLessThan(-1);
    expect(report.summary).toContain('dipping');
    expect(report.summary).toContain('ducking');

    const none = await carveClips(
      [{ id: 'clp_voice', file: voicePath, start: 10, duration: 2, in: 0, speed: 1 }],
      [{ id: 'clp_bed', file: bedPath, start: 0, duration: 2, in: 0, speed: 1 }],
      0.25,
    );
    expect(none).toEqual([]);
  }, 30_000);
});
