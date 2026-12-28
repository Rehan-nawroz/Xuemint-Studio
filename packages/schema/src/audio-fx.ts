/**
 * Audio FX chain presets and profiles: named combinations of the clip sound controls Xuemint
 * already renders (three-band EQ, compressor, reverb send, volume, pitch, fades). A profile
 * supplies the defaults for a kind of sound (voice, music, sfx); a preset layers its own
 * settings over the profile and expands into ordinary `clip.update` arguments.
 */

export type AudioFxCategory = 'voice' | 'music' | 'repair' | 'character' | 'utility';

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
    ...(compressor === undefined ? {} : { compressor }),
    ...(reverb === undefined ? {} : { reverb }),
    ...(volume === undefined ? {} : { volume }),
    ...(preset.pitch === undefined ? {} : { pitch: preset.pitch }),
    ...(fadeIn === undefined ? {} : { fadeIn }),
    ...(fadeOut === undefined ? {} : { fadeOut }),
  };
}
