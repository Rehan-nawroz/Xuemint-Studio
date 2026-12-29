/**
 * Audio FX chain presets and profiles: named combinations of the clip sound controls Xuemint
 * already renders (three-band EQ, compressor, reverb send, volume, pitch, fades). A profile
 * supplies the defaults for a kind of sound (voice, music, sfx); a preset layers its own
 * settings over the profile and expands into ordinary `clip.update` arguments.
 */

import type { AudioEqBand } from './audio.js';

export type AudioFxCategory = 'voice' | 'music' | 'repair' | 'character' | 'space' | 'utility';

export type AudioFxProfileName = 'voice' | 'music' | 'sfx';

export type AudioFxEq = { low?: number; mid?: number; high?: number; lowHz?: number; midHz?: number; highHz?: number };

export type AudioFxCompressor = { threshold?: number; ratio?: number; attack?: number; release?: number; makeup?: number };

export type AudioFxReverb = { send?: number; decay?: number; predelay?: number };

export type AudioFxPreset = {
  id: string;
  name: string;
  category: AudioFxCategory;
  description: string;
  eq?: AudioFxEq;
  eqBands?: AudioEqBand[];
  compressor?: AudioFxCompressor;
  reverb?: AudioFxReverb;
  volume?: number;
  pitch?: number;
  fadeIn?: number;
  fadeOut?: number;
};

export type AudioFxProfile = {
  name: AudioFxProfileName;
  description: string;
  eq?: AudioFxEq;
  compressor?: AudioFxCompressor;
  reverb?: AudioFxReverb;
  volume?: number;
  fadeIn?: number;
  fadeOut?: number;
};

export const AUDIO_FX_PROFILES: Record<AudioFxProfileName, AudioFxProfile> = {
  voice: {
    name: 'voice',
    description: 'Spoken word: gentle low cut, presence lift and a light compressor.',
    eq: { low: -2, mid: 2, high: 1 },
    compressor: { threshold: -18, ratio: 3, attack: 10, release: 150, makeup: 2 },
    volume: 1,
  },
  music: {
    name: 'music',
    description: 'Music bed: slight low and high lift, sitting a little under unity.',
    eq: { low: 1, mid: 0, high: 1 },
    volume: 0.8,
  },
  sfx: {
    name: 'sfx',
    description: 'Sound effect: full level with a short tail fade.',
    volume: 1,
    fadeOut: 0.1,
  },
};

export const AUDIO_FX_PRESETS: AudioFxPreset[] = [
  {
    id: 'voice-clean',
    name: 'Clean Voice',
    category: 'voice',
    description: 'Cuts rumble and mud, evens out the level and adds a little clarity.',
    eq: { low: -3, mid: 2.5, high: 1.5 },
    compressor: { threshold: -18, ratio: 3, attack: 10, release: 150, makeup: 2 },
  },
  {
    id: 'voice-broadcast',
    name: 'Broadcast Voice',
    category: 'voice',
    description: 'Tight, present radio voice with a firm compressor and a touch of room.',
    eq: { low: -4, mid: 3, high: 2 },
    compressor: { threshold: -20, ratio: 4, attack: 5, release: 120, makeup: 3 },
    reverb: { send: 0.08, decay: 0.6, predelay: 15 },
  },
  {
    id: 'voice-warm',
    name: 'Warm Voice',
    category: 'voice',
    description: 'Fuller low end and softer highs for a relaxed narration.',
    eq: { low: 1.5, mid: 1, high: -1.5 },
    compressor: { threshold: -18, ratio: 2.5, attack: 15, release: 180, makeup: 1 },
  },
  {
    id: 'voice-phone',
    name: 'Phone Call',
    category: 'character',
    description: 'Narrow telephone band with a honky midrange and heavy compression.',
    eq: { low: -12, mid: 6, high: -9 },
    compressor: { threshold: -22, ratio: 6, attack: 3, release: 100, makeup: 4 },
  },
  {
    id: 'voice-radio',
    name: 'Radio',
    category: 'character',
    description: 'Scooped lows and highs, pushed mids and a hard compressor.',
    eq: { low: -8, mid: 4, high: -4 },
    compressor: { threshold: -24, ratio: 8, attack: 2, release: 80, makeup: 6 },
  },
  {
    id: 'rumble-cut',
    name: 'Rumble Cut',
    category: 'repair',
    description: 'Rolls off low-frequency rumble and handling noise.',
    eq: { low: -6, mid: 0, high: 0 },
  },
  {
    id: 'boom-tame',
    name: 'Boom Tame',
    category: 'repair',
    description: 'Pulls down boxy low-mid build-up.',
    eq: { low: -4, mid: -1.5, high: 0 },
  },
  {
    id: 'harsh-tame',
    name: 'Harsh Tame',
    category: 'repair',
    description: 'Softens harsh sibilance and brittle highs.',
    eq: { low: 0, mid: -1.5, high: -5 },
  },
  {
    id: 'music-bed',
    name: 'Music Bed',
    category: 'music',
    description: 'Sits under a voiceover with a gentle fade in and out.',
    eq: { low: 1, mid: -1, high: 1 },
    volume: 0.7,
    fadeIn: 0.5,
    fadeOut: 1.5,
  },
  {
    id: 'music-cinematic',
    name: 'Cinematic Score',
    category: 'music',
    description: 'Weighty lows and a wide reverb tail.',
    eq: { low: 2, mid: 0, high: 1 },
    reverb: { send: 0.15, decay: 2.2, predelay: 25 },
    volume: 0.85,
  },
  {
    id: 'music-lofi',
    name: 'Lo-fi',
    category: 'character',
    description: 'Warm lows and rolled-off highs for a tape-like bed.',
    eq: { low: 2, mid: -2, high: -6 },
    volume: 0.8,
  },
  {
    id: 'sfx-punch',
    name: 'Punchy SFX',
    category: 'utility',
    description: 'Lifts an effect forward with a fast compressor and a short tail fade.',
    eq: { low: 2, mid: 1, high: 1 },
    compressor: { threshold: -16, ratio: 4, attack: 5, release: 100, makeup: 2 },
    fadeOut: 0.15,
  },
  {
    id: 'loud',
    name: 'Loud',
    category: 'utility',
    description: 'Raises the level with a compressor to keep peaks in check.',
    volume: 1.4,
    compressor: { threshold: -14, ratio: 3, attack: 10, release: 150, makeup: 2 },
  },
  {
    id: 'quiet',
    name: 'Quiet',
    category: 'utility',
    description: 'Drops the level to sit under other sound.',
    volume: 0.6,
  },
  {
    id: 'megaphone',
    name: 'Megaphone',
    category: 'character',
    description: 'Shouted through a horn, with the slap that comes with it.',
    eqBands: [
      { kind: 'highpass', hz: 700, gain: 0, q: 0.707 },
      { kind: 'lowpass', hz: 4000, gain: 0, q: 0.707 },
      { kind: 'peaking', hz: 1900, gain: 14, q: 3 },
      { kind: 'peaking', hz: 3200, gain: 6, q: 3 },
    ],
    compressor: { threshold: -20, ratio: 6, attack: 3, release: 100, makeup: 4 },
    reverb: { send: 0.28, decay: 0.12, predelay: 65 },
  },
  {
    id: 'lofi-tape',
    name: 'Tape',
    category: 'character',
    description: 'Worn, warm and slightly unsteady, like a played-out cassette.',
    eqBands: [
      { kind: 'lowpass', hz: 6500, gain: 0, q: 0.707 },
      { kind: 'lowshelf', hz: 120, gain: 2, q: 1 },
    ],
    compressor: { threshold: -14, ratio: 2, attack: 20, release: 250, makeup: 1 },
  },
  {
    id: 'pa-system',
    name: 'Tannoy',
    category: 'character',
    description: 'Announced across a concourse.',
    eqBands: [
      { kind: 'highpass', hz: 250, gain: 0, q: 0.707 },
      { kind: 'lowpass', hz: 5000, gain: 0, q: 0.707 },
      { kind: 'peaking', hz: 2400, gain: 9, q: 2 },
    ],
    reverb: { send: 0.25, decay: 1.4, predelay: 40 },
  },
  {
    id: 'intercom',
    name: 'Intercom',
    category: 'character',
    description: 'Buzzed through a door panel, squelch and all.',
    eqBands: [
      { kind: 'highpass', hz: 500, gain: 0, q: 0.707 },
      { kind: 'lowpass', hz: 3000, gain: 0, q: 0.707 },
      { kind: 'peaking', hz: 2000, gain: 6, q: 2 },
    ],
    compressor: { threshold: -24, ratio: 8, attack: 2, release: 80, makeup: 4 },
  },
  {
    id: 'chipmunk',
    name: 'Chipmunk',
    category: 'character',
    description: 'Small, fast and squeaky.',
    pitch: 7,
    eqBands: [{ kind: 'highshelf', hz: 4000, gain: 3, q: 1 }],
  },
  {
    id: 'giant',
    name: 'Giant',
    category: 'character',
    description: 'Huge, slow and deep.',
    pitch: -5,
    eqBands: [{ kind: 'lowshelf', hz: 150, gain: 4, q: 1 }],
    compressor: { threshold: -18, ratio: 3, attack: 10, release: 120, makeup: 2 },
  },
  {
    id: 'monster',
    name: 'Monster',
    category: 'character',
    description: 'Deep, rough and too close.',
    pitch: -8,
    compressor: { threshold: -20, ratio: 5, attack: 5, release: 150, makeup: 3 },
    reverb: { send: 0.22, decay: 0.7, predelay: 15 },
  },
  {
    id: 'room-tight',
    name: 'Tight Room',
    category: 'space',
    description: 'A small hard room: presence without wash.',
    reverb: { send: 0.18, decay: 0.35, predelay: 8 },
  },
  {
    id: 'room-natural',
    name: 'Natural Room',
    category: 'space',
    description: 'Sounds recorded somewhere rather than nowhere.',
    reverb: { send: 0.25, decay: 1, predelay: 20 },
  },
  {
    id: 'hall',
    name: 'Hall',
    category: 'space',
    description: 'Long and open, for something that should sit far back.',
    reverb: { send: 0.4, decay: 2.8, predelay: 35 },
  },
  {
    id: 'slap-echo',
    name: 'Slap Echo',
    category: 'space',
    description: 'One quick repeat: rockabilly vocal, not a wash.',
    reverb: { send: 0.22, decay: 0.12, predelay: 110 },
  },
  {
    id: 'dub-throw',
    name: 'Dub Throw',
    category: 'space',
    description: 'Repeats that trail off well behind the beat.',
    reverb: { send: 0.3, decay: 1.6, predelay: 200 },
  },
];

/** Named jobs: a single peaking band with its frequency already chosen, for the complaints authors hear. */
export type AudioFxJob = {
  id: string;
  name: string;
  does: string;
  band: { hz: number; gain: number; q: number };
};

export const AUDIO_FX_JOBS: AudioFxJob[] = [
  { id: 'tame-boominess', name: 'Tame Boominess', does: 'Too much low-end body, so it booms.', band: { hz: 200, gain: -4, q: 1.4 } },
  { id: 'reduce-mud', name: 'Reduce Mud', does: 'Muffled, like it is behind cardboard.', band: { hz: 250, gain: -3, q: 1.2 } },
  { id: 'reduce-boxiness', name: 'Reduce Boxiness', does: 'Sounds like a small room, or a box.', band: { hz: 400, gain: -3, q: 1.4 } },
  { id: 'add-clarity', name: 'Add Clarity', does: 'It is hard to make out because it sits back.', band: { hz: 3000, gain: 2.5, q: 1 } },
  { id: 'soften-harshness', name: 'Soften Harshness', does: 'Harsh and tiring to listen to.', band: { hz: 3200, gain: -3, q: 1.6 } },
];

export function findAudioFxJob(id: string): AudioFxJob | undefined {
  return AUDIO_FX_JOBS.find((job) => job.id === id);
}

/** The clip sound arguments for a job: one peaking band to merge into the clip's `eqBands`. */
export function audioFxJobArgs(job: AudioFxJob): { eqBands: AudioEqBand[] } {
  return { eqBands: [{ kind: 'peaking', hz: job.band.hz, gain: job.band.gain, q: job.band.q }] };
}

/** Bass, middle and treble as parametric bands (the 3-band EQ layout). */
export const AUDIO_FX_EQ_3: readonly AudioEqBand[] = [
  { kind: 'lowshelf', hz: 200, gain: 0, q: 1 },
  { kind: 'peaking', hz: 1000, gain: 0, q: 0.9 },
  { kind: 'highshelf', hz: 4000, gain: 0, q: 1 },
];

/** Five named bands: bass, warmth, middle, clarity and air. */
export const AUDIO_FX_EQ_5: readonly AudioEqBand[] = [
  { kind: 'lowshelf', hz: 160, gain: 0, q: 1 },
  { kind: 'peaking', hz: 350, gain: 0, q: 1 },
  { kind: 'peaking', hz: 1000, gain: 0, q: 0.9 },
  { kind: 'peaking', hz: 3000, gain: 0, q: 1 },
  { kind: 'highshelf', hz: 9000, gain: 0, q: 1 },
];

export function findAudioFxPreset(id: string): AudioFxPreset | undefined {
  return AUDIO_FX_PRESETS.find((preset) => preset.id === id);
}

export function findAudioFxProfile(name: string): AudioFxProfile | undefined {
  return (AUDIO_FX_PROFILES as Record<string, AudioFxProfile | undefined>)[name];
}

function mergeEq(base: AudioFxEq | undefined, over: AudioFxEq | undefined): AudioFxEq | undefined {
  if (base === undefined && over === undefined) return undefined;
  return { ...(base ?? {}), ...(over ?? {}) };
}

function mergeCompressor(base: AudioFxCompressor | undefined, over: AudioFxCompressor | undefined): AudioFxCompressor | undefined {
  if (base === undefined && over === undefined) return undefined;
  return { ...(base ?? {}), ...(over ?? {}) };
}

/**
 * Expand a preset (optionally over a profile's defaults) into the clip sound arguments:
 * `eq`, `compressor`, `reverb`, `volume`, `pitch`, `fadeIn` and `fadeOut`.
 */
export function audioFxPresetArgs(preset: AudioFxPreset, profile?: AudioFxProfileName): Record<string, unknown> {
  const base = profile === undefined ? undefined : AUDIO_FX_PROFILES[profile];
  const eq = mergeEq(base?.eq, preset.eq);
  const compressor = mergeCompressor(base?.compressor, preset.compressor);
  const reverb = preset.reverb ?? base?.reverb;
  const volume = preset.volume ?? base?.volume;
  const fadeIn = preset.fadeIn ?? base?.fadeIn;
  const fadeOut = preset.fadeOut ?? base?.fadeOut;
  return {
    ...(eq === undefined ? {} : { eq }),
    ...(preset.eqBands === undefined ? {} : { eqBands: preset.eqBands }),
    ...(compressor === undefined ? {} : { compressor }),
    ...(reverb === undefined ? {} : { reverb }),
    ...(volume === undefined ? {} : { volume }),
    ...(preset.pitch === undefined ? {} : { pitch: preset.pitch }),
    ...(fadeIn === undefined ? {} : { fadeIn }),
    ...(fadeOut === undefined ? {} : { fadeOut }),
  };
}
