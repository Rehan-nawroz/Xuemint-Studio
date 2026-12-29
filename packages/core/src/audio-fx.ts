import {
  DuckSchema,
  MAX_EQ_BANDS,
  XuemintError,
  audioFxJobArgs,
  audioFxPresetArgs,
  findAudioFxJob,
  findAudioFxPreset,
  findAudioFxProfile,
  type AudioEqBand,
  type AudioFxPreset,
  type AudioFxProfileName,
  type Keyframe,
  type Project,
} from '@xuemint/schema';
import type { PresetOp } from './presets.js';

/**
 * Audio FX chain helpers: expand a named sound preset onto clips, and carve a music bed under
 * a voice track with sidechain ducking.
 */

export type AudioFxApplyOptions = {
  /** Aim the preset at one clip instead of every clip on the audio tracks. */
  clipId?: string;
  /** Profile defaults layered under the preset (voice, music, sfx). */
  profile?: AudioFxProfileName;
};

export type AudioFxApply = { preset: AudioFxPreset; ops: PresetOp[]; clipIds: string[] };

function audioTargets(project: Project, clipId?: string): string[] {
  if (clipId !== undefined) {
    const clip = project.tracks.flatMap((track) => track.clips).find((candidate) => candidate.id === clipId);
    if (clip === undefined) throw new XuemintError('CLIP_NOT_FOUND', `No clip ${clipId} in this project.`, { clipId });
    return [clip.id];
  }
  const audioClips = project.tracks.filter((track) => track.kind === 'audio' && !track.locked).flatMap((track) => track.clips.map((clip) => clip.id));
  if (audioClips.length > 0) return audioClips;
  const mediaClips = project.tracks
    .filter((track) => track.kind === 'video' && !track.locked)
    .flatMap((track) => track.clips.filter((clip) => clip.assetId !== null).map((clip) => clip.id));
  if (mediaClips.length === 0) {
    throw new XuemintError('INVALID_ARGS', 'No audio clips to apply the preset to: add a clip with sound or pass clipId.', {});
  }
  return mediaClips;
}

/** Expand an audio FX preset into `clip.update` operations for the target clips. */
export function audioFxOps(project: Project, presetId: string, options: AudioFxApplyOptions = {}): AudioFxApply {
  const preset = findAudioFxPreset(presetId);
  if (preset === undefined) {
    throw new XuemintError('INVALID_ARGS', `No audio FX preset "${presetId}". List them with audio-fx list.`, { preset: presetId });
  }
  if (options.profile !== undefined && findAudioFxProfile(options.profile) === undefined) {
    throw new XuemintError('INVALID_ARGS', `No audio FX profile "${options.profile}"; use voice, music or sfx.`, { profile: options.profile });
  }
  const args = audioFxPresetArgs(preset, options.profile);
  const clipIds = audioTargets(project, options.clipId);
  const ops: PresetOp[] = clipIds.map((clipId) => ({ op: 'clip.update', args: { clipId, ...args } }));
  return { preset, ops, clipIds };
}

/** Expand a named job (one peaking band at a chosen frequency) onto the target clips' `eqBands`. */
export function audioFxJobOps(project: Project, jobId: string, options: AudioFxApplyOptions = {}): AudioFxApply {
  const job = findAudioFxJob(jobId);
  if (job === undefined) {
    throw new XuemintError('INVALID_ARGS', `No audio FX job "${jobId}". List them with audio-fx list.`, { job: jobId });
  }
  const band = audioFxJobArgs(job).eqBands[0]!;
  const clipIds = audioTargets(project, options.clipId);
  const ops: PresetOp[] = clipIds.map((clipId) => {
    const clip = project.tracks.flatMap((track) => track.clips).find((candidate) => candidate.id === clipId)!;
    const same = (existing: AudioEqBand): boolean => existing.kind === band.kind && existing.hz === band.hz;
    const kept = clip.eqBands.filter((existing) => !same(existing));
    if (kept.length + 1 > MAX_EQ_BANDS) {
      throw new XuemintError('INVALID_ARGS', `Clip ${clipId} already has ${MAX_EQ_BANDS} EQ bands; clear one before adding ${job.name}.`, { clipId, job: job.id });
    }
    return { op: 'clip.update', args: { clipId, eqBands: [...kept, band] } };
  });
  return { preset: { id: job.id, name: job.name, category: 'repair', description: job.does }, ops, clipIds };
}

export type CarveOptions = {
  /** Music track to duck; defaults to every audio or media track other than the voice track. */
  musicTrackId?: string;
  /** dB drop under the voice (0..24, default 12). */
  amount?: number;
  /** Attack in ms (1..2000, default 15). */
  attack?: number;
  /** Release in ms (10..5000, default 250). */
  release?: number;
  /** Voice threshold in dB (-60..0, default -30). */
  threshold?: number;
};

export type CarveResult = { ops: PresetOp[]; clipIds: string[]; voiceTrackId: string; duck: { by: string; amount: number; attack: number; release: number; threshold: number } };

/**
 * Voiceover carve: duck the music (or chosen track) under the voice track with sidechain
 * ducking, so the bed dips whenever the voice speaks.
 */
export function carveOps(project: Project, voiceTrackId: string, options: CarveOptions = {}): CarveResult {
  const voice = project.tracks.find((track) => track.id === voiceTrackId);
  if (voice === undefined) {
    throw new XuemintError('TRACK_NOT_FOUND', `No track ${voiceTrackId} in this project.`, { trackId: voiceTrackId });
  }
  if (voice.kind === 'caption') {
    throw new XuemintError('INVALID_ARGS', `Track ${voiceTrackId} is a caption track; carve needs the voice track with sound.`, { trackId: voiceTrackId });
  }
  let targets: typeof project.tracks;
  if (options.musicTrackId !== undefined) {
    const music = project.tracks.find((track) => track.id === options.musicTrackId);
    if (music === undefined) {
      throw new XuemintError('TRACK_NOT_FOUND', `No track ${options.musicTrackId} in this project.`, { trackId: options.musicTrackId });
    }
    if (music.id === voiceTrackId) {
      throw new XuemintError('INVALID_ARGS', `Track ${voiceTrackId} cannot be carved under itself; pick the music track.`, { trackId: voiceTrackId });
    }
    if (music.kind === 'caption') {
      throw new XuemintError('INVALID_ARGS', `Track ${music.id} is a caption track; carve ducks sound tracks.`, { trackId: music.id });
    }
    targets = [music];
  } else {
    const audioTracks = project.tracks.filter((track) => track.id !== voiceTrackId && track.kind === 'audio' && !track.locked);
    targets = audioTracks.length > 0 ? audioTracks : project.tracks.filter((track) => track.id !== voiceTrackId && track.kind === 'video' && !track.locked);
  }
  const duck = DuckSchema.parse({
    by: voiceTrackId,
    ...(options.amount === undefined ? {} : { amount: options.amount }),
    ...(options.attack === undefined ? {} : { attack: options.attack }),
    ...(options.release === undefined ? {} : { release: options.release }),
    ...(options.threshold === undefined ? {} : { threshold: options.threshold }),
  });
  const clipIds: string[] = [];
  for (const track of targets) {
    for (const clip of track.clips) {
      if (clip.assetId === null && clip.compId === null) continue;
      clipIds.push(clip.id);
    }
  }
  if (clipIds.length === 0) {
    throw new XuemintError('INVALID_ARGS', 'No music clips to carve under the voice track.', { voiceTrackId });
  }
  const ops: PresetOp[] = clipIds.map((clipId) => ({ op: 'clip.update', args: { clipId, duck } }));
  return { ops, clipIds, voiceTrackId, duck };
}

export type CarveBandInput = { freq: number; gainDb: number; q: number };

export type CarveClipMeasure = {
  clipId: string;
  /** Peaking bands to dip the bed in: centre Hz, gain dB (negative cuts) and Q. */
  bands: readonly CarveBandInput[];
  /** Linear volume keyframes on the clip's own clock (from the measured duck envelope). */
  volumeKeys: readonly Keyframe[];
};

/**
 * Apply a measured voiceover carve: write the analysed peaking bands onto each bed clip's
 * `eqBands` (replacing any earlier carve bands) and the duck envelope onto `keyframes.volume`.
 */
export function carveBandOps(project: Project, measures: readonly CarveClipMeasure[]): { ops: PresetOp[]; clipIds: string[] } {
  if (measures.length === 0) {
    throw new XuemintError('INVALID_ARGS', 'No bed clips to carve: the voice and music clips do not overlap.', {});
  }
  const ops: PresetOp[] = [];
  const clipIds: string[] = [];
  for (const measure of measures) {
    const clip = project.tracks.flatMap((track) => track.clips).find((candidate) => candidate.id === measure.clipId);
    if (clip === undefined) throw new XuemintError('CLIP_NOT_FOUND', `No clip ${measure.clipId} in this project.`, { clipId: measure.clipId });
    const eqBands: AudioEqBand[] = measure.bands.slice(0, MAX_EQ_BANDS).map((band) => ({ kind: 'peaking', hz: band.freq, gain: band.gainDb, q: band.q }));
    const args: Record<string, unknown> = { clipId: measure.clipId, eqBands };
    if (measure.volumeKeys.length > 0) args.keyframes = { ...clip.keyframes, volume: measure.volumeKeys };
    ops.push({ op: 'clip.update', args });
    clipIds.push(measure.clipId);
  }
  return { ops, clipIds };
}
