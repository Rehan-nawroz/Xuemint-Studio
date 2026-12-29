import { resolve } from 'node:path';
import { ProjectStore, audioFxJobOps, audioFxOps, carveBandOps, carveOps, type CarveClipMeasure } from '@xuemint/core';
import {
  DEFAULT_TARGET_LUFS,
  absoluteLoudnessPlan,
  absoluteOutcome,
  analyzeAudio,
  analyzeRhythm,
  audioNormalizationPlan,
  carveClips,
  carveVolumeKeys,
  detectSections,
  levellerKeyframes,
  levellerPoints,
  measureLoudness,
  probeMedia,
  type CarveClipInput,
  type NormalizationTrack,
} from '@xuemint/render';
import {
  AUDIO_FX_JOBS,
  AUDIO_FX_PRESETS,
  AUDIO_FX_PROFILES,
  XuemintError,
  findAudioFxJob,
  findAudioFxPreset,
  findAudioFxProfile,
  type AudioFxProfileName,
  type Project,
} from '@xuemint/schema';
import { UsageError, number, value } from '../flags.js';
import { resolveAuthor, type CliIo } from '../run.js';
import type { ParsedArgs } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

const PROFILES: readonly AudioFxProfileName[] = ['voice', 'music', 'sfx'];

/**
 * `audio-fx list` prints the sound presets, profiles and jobs; `audio-fx apply <dir> <preset|job>`
 * expands a preset (optionally over a profile's defaults) into clip sound settings on the audio
 * clips or one clip, or adds a job's peaking band to the clips' `eqBands`.
 */
export async function audioFxCommand(parsed: ParsedArgs, io: CliIo, json: boolean): Promise<number> {
  const action = parsed.positionals[0];
  if (action === 'list') {
    if (json) {
      io.out(JSON.stringify({ ok: true, presets: AUDIO_FX_PRESETS, profiles: Object.values(AUDIO_FX_PROFILES), jobs: AUDIO_FX_JOBS }));
      return 0;
    }
    for (const preset of AUDIO_FX_PRESETS) {
      io.out(`${preset.id}  ${preset.category}  ${preset.name}  ${preset.description}`);
    }
    for (const job of AUDIO_FX_JOBS) {
      io.out(`${job.id}  job  ${job.name}  ${job.does}`);
    }
    io.out(
      `${AUDIO_FX_PRESETS.length} preset${AUDIO_FX_PRESETS.length === 1 ? '' : 's'}, ${AUDIO_FX_JOBS.length} jobs; profiles: ${PROFILES.join(', ')}`,
    );
    return 0;
  }
  if (action === 'apply') {
    const dir = parsed.positionals[1];
    const presetId = parsed.positionals[2];
    if (dir === undefined || presetId === undefined) {
      throw new UsageError('audio-fx apply needs a project directory and a preset or job id: xuemint audio-fx apply ./film voice-clean --clip clp_1');
    }
    const profileRaw = value(parsed, 'profile');
    if (profileRaw !== undefined && findAudioFxProfile(profileRaw) === undefined) {
      throw new UsageError(`--profile must be one of ${PROFILES.join(', ')}`);
    }
    const clipId = value(parsed, 'clip');
    const author = resolveAuthor(io.env);
    const store = await ProjectStore.open(resolve(io.cwd, dir), { probe: probeMedia });
    try {
      const project = store.read();
      const isPreset = findAudioFxPreset(presetId) !== undefined;
      const isJob = !isPreset && findAudioFxJob(presetId) !== undefined;
      if (!isPreset && !isJob) {
        throw new UsageError(`unknown audio FX preset or job "${presetId}"; list them with audio-fx list`);
      }
      if (isJob && profileRaw !== undefined) {
        throw new UsageError('--profile applies to presets, not jobs');
      }
      const applied = isPreset
        ? audioFxOps(project, presetId, {
            ...(clipId === undefined ? {} : { clipId }),
            ...(profileRaw === undefined ? {} : { profile: profileRaw as AudioFxProfileName }),
          })
        : audioFxJobOps(project, presetId, { ...(clipId === undefined ? {} : { clipId }) });
      const result = await store.apply({ author, ops: applied.ops });
      const report = {
        ok: true,
        ...(isJob ? { job: applied.preset.id } : { preset: applied.preset.id }),
        profile: profileRaw ?? null,
        clipIds: applied.clipIds,
        ops: applied.ops.length,
        revision: result.project.revision,
      };
      if (json) {
        io.out(JSON.stringify(report));
      } else {
        io.out(`Applied ${applied.preset.name} to ${applied.clipIds.length} clip${applied.clipIds.length === 1 ? '' : 's'}.`);
        io.out(`${result.project.name} (${result.project.id}) revision ${result.project.revision}`);
      }
      return 0;
    } finally {
      await store.close();
    }
  }
  throw new UsageError(
    'audio-fx takes list or apply: xuemint audio-fx list [--json] | audio-fx apply <dir> <preset|job> [--clip <id>] [--profile voice|music|sfx] [--json]',
  );
}

function clipAsset(project: Project, clip: { assetId: string | null }) {
  return clip.assetId === null ? undefined : project.assets.find((candidate) => candidate.id === clip.assetId);
}

function targetTracks(project: Project, voiceTrackId: string, musicTrackId: string | undefined) {
  if (musicTrackId !== undefined) {
    const music = project.tracks.find((track) => track.id === musicTrackId);
    if (music === undefined) throw new XuemintError('TRACK_NOT_FOUND', `No track ${musicTrackId} in this project.`, { trackId: musicTrackId });
    if (music.id === voiceTrackId) {
      throw new XuemintError('INVALID_ARGS', `Track ${voiceTrackId} cannot be carved under itself; pick the music track.`, { trackId: voiceTrackId });
    }
    if (music.kind === 'caption') {
      throw new XuemintError('INVALID_ARGS', `Track ${music.id} is a caption track; carve ducks sound tracks.`, { trackId: music.id });
    }
    return [music];
  }
  const audioTracks = project.tracks.filter((track) => track.id !== voiceTrackId && track.kind === 'audio' && !track.locked);
  return audioTracks.length > 0 ? audioTracks : project.tracks.filter((track) => track.id !== voiceTrackId && track.kind === 'video' && !track.locked);
}

/** Measure every bed clip against the voice clips that overlap it: bands to dip and the duck envelope. */
async function measuredCarve(
  dir: string,
  project: Project,
  voiceTrackId: string,
  musicTrackId: string | undefined,
  strength: number,
): Promise<{ measures: CarveClipMeasure[]; summaries: string[] }> {
  const voice = project.tracks.find((track) => track.id === voiceTrackId);
  if (voice === undefined) throw new XuemintError('TRACK_NOT_FOUND', `No track ${voiceTrackId} in this project.`, { trackId: voiceTrackId });
  if (voice.kind === 'caption') {
    throw new XuemintError('INVALID_ARGS', `Track ${voiceTrackId} is a caption track; carve needs the voice track with sound.`, { trackId: voiceTrackId });
  }
  const voiceClips: CarveClipInput[] = voice.clips
    .map((clip) => ({ clip, asset: clipAsset(project, clip) }))
    .filter((entry) => entry.asset !== undefined && entry.asset.kind !== 'image')
    .map(({ clip, asset }) => ({
      id: clip.id,
      file: resolve(dir, asset!.path),
      start: clip.start,
      duration: clip.duration,
      in: clip.in,
      speed: clip.speed,
    }));
  if (voiceClips.length === 0) {
    throw new XuemintError('INVALID_ARGS', `Voice track ${voiceTrackId} plays no media with sound to measure.`, { trackId: voiceTrackId });
  }
  const bedClips: CarveClipInput[] = targetTracks(project, voiceTrackId, musicTrackId).flatMap((track) =>
    track.clips.flatMap((clip) => {
      const asset = clipAsset(project, clip);
      if (asset === undefined) return [];
      return [{ id: clip.id, file: resolve(dir, asset.path), start: clip.start, duration: clip.duration, in: clip.in, speed: clip.speed }];
    }),
  );
  const reports = await carveClips(voiceClips, bedClips, strength);
  return {
    measures: reports.map((report) => ({ clipId: report.clipId, bands: report.bands, volumeKeys: carveVolumeKeys(report.duck, report.duration) })),
    summaries: reports.map((report) => report.summary),
  };
}

/**
 * `carve` makes room for the voice track under the music: without `--strength` it sets sidechain
 * ducking on the bed clips; with `--strength` it measures the voice and bed audio and writes the
 * bands to dip (`eqBands`) plus the duck envelope (`keyframes.volume`) onto each bed clip.
 */
export async function carveCommand(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed } = context;
  const voiceTrackId = value(parsed, 'voice');
  if (voiceTrackId === undefined) throw new UsageError('carve needs --voice <trackId>');
  const musicTrackId = value(parsed, 'music');
  const project = store.read();
  const strengthRaw = value(parsed, 'strength');
  if (strengthRaw !== undefined) {
    const strength = number(parsed, 'strength');
    if (!(strength >= 0 && strength <= 1)) throw new UsageError('--strength must be between 0 and 1');
    const { measures, summaries } = await measuredCarve(store.dir, project, voiceTrackId, musicTrackId, strength);
    if (measures.length === 0) {
      throw new XuemintError('INVALID_ARGS', 'No music clips overlap the voice track; nothing to carve.', { voiceTrackId });
    }
    const carved = carveBandOps(project, measures);
    const result = await store.apply({ author, ops: carved.ops });
    const summary = summaries[0] ?? '';
    const report = {
      ok: true,
      mode: 'band-dip',
      voiceTrackId,
      clipIds: carved.clipIds,
      strength,
      bands: measures.reduce((count, measure) => count + measure.bands.length, 0),
      summary,
      revision: result.project.revision,
    };
    if (parsed.switches.has('json')) return { project: result.project, note: '', raw: JSON.stringify(report) };
    return {
      project: result.project,
      note: `Carved ${carved.clipIds.length} clip${carved.clipIds.length === 1 ? '' : 's'} under ${voiceTrackId}: ${summary}.`,
    };
  }
  const carved = carveOps(project, voiceTrackId, {
    ...(musicTrackId === undefined ? {} : { musicTrackId }),
    ...(value(parsed, 'amount') === undefined ? {} : { amount: number(parsed, 'amount') }),
    ...(value(parsed, 'attack') === undefined ? {} : { attack: number(parsed, 'attack') }),
    ...(value(parsed, 'release') === undefined ? {} : { release: number(parsed, 'release') }),
    ...(value(parsed, 'threshold') === undefined ? {} : { threshold: number(parsed, 'threshold') }),
  });
  const result = await store.apply({ author, ops: carved.ops });
  const report = {
    ok: true,
    mode: 'duck',
    voiceTrackId: carved.voiceTrackId,
    clipIds: carved.clipIds,
    duck: carved.duck,
    revision: result.project.revision,
  };
  if (parsed.switches.has('json')) return { project: result.project, note: '', raw: JSON.stringify(report) };
  return {
    project: result.project,
    note: `Carved ${carved.clipIds.length} clip${carved.clipIds.length === 1 ? '' : 's'} under ${voiceTrackId} (duck ${carved.duck.amount} dB).`,
  };
}

/** `leveller` measures a clip's audio and writes volume keyframes that even out its levels. */
export async function levellerCommand(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed } = context;
  const clipId = value(parsed, 'clip');
  if (clipId === undefined) throw new UsageError('leveller needs --clip <clipId>');
  const project = store.read();
  const clip = project.tracks.flatMap((track) => track.clips).find((candidate) => candidate.id === clipId);
  if (clip === undefined) throw new XuemintError('CLIP_NOT_FOUND', `No clip ${clipId} in this project.`, { clipId });
  if (clip.assetId === null) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clipId} plays no media asset; leveller needs a clip with sound.`, { clipId });
  }
  const asset = project.assets.find((candidate) => candidate.id === clip.assetId);
  if (asset === undefined) {
    throw new XuemintError('ASSET_NOT_FOUND', `Clip ${clipId} points at missing asset ${clip.assetId}.`, { clipId, assetId: clip.assetId });
  }
  const strength = number(parsed, 'strength', 0.5);
  const speed = clip.speed;
  const report = await levellerPoints(resolve(store.dir, asset.path), {
    strength,
    start: clip.in,
    end: clip.in + clip.duration * speed,
  });
  const keys = levellerKeyframes(report.points, clip.duration);
  if (keys.length === 0) {
    const empty = { ok: true, clipId, applied: false, points: 0, summary: report.summary, revision: project.revision };
    if (parsed.switches.has('json')) return { project, note: '', raw: JSON.stringify(empty) };
    return { project, note: `${report.summary}.` };
  }
  if (parsed.switches.has('dry-run')) {
    const dry = {
      ok: true,
      clipId,
      applied: false,
      points: keys.length,
      summary: report.summary,
      keyframes: keys,
      revision: project.revision,
    };
    if (parsed.switches.has('json')) return { project, note: '', raw: JSON.stringify(dry) };
    return { project, note: `Would write ${keys.length} volume keyframe${keys.length === 1 ? '' : 's'} on ${clipId}: ${report.summary}.` };
  }
  const result = await store.apply({
    author,
    ops: [{ op: 'clip.update', args: { clipId, keyframes: { ...clip.keyframes, volume: keys } } }],
  });
  const applied = {
    ok: true,
    clipId,
    applied: true,
    points: keys.length,
    summary: report.summary,
    revision: result.project.revision,
  };
  if (parsed.switches.has('json')) return { project: result.project, note: '', raw: JSON.stringify(applied) };
  return { project: result.project, note: `Wrote ${keys.length} volume keyframe${keys.length === 1 ? '' : 's'} on ${clipId}: ${report.summary}.` };
}

/** `sections` detects musical sections in an audio or video file. */
export async function sectionsCommand(context: CommandContext): Promise<CommandResult> {
  const { store, parsed } = context;
  const raw = value(parsed, 'file');
  if (raw === undefined) throw new UsageError('sections needs --file <audio|video>');
  const file = resolve(store.dir, raw);
  const minSeconds = value(parsed, 'min-length') === undefined ? undefined : number(parsed, 'min-length');
  const report = await detectSections(file, {
    ...(minSeconds === undefined ? {} : { minSeconds }),
    snap: !parsed.switches.has('no-snap'),
  });
  if (parsed.switches.has('json')) {
    return { project: store.read(), note: '', raw: JSON.stringify({ ok: true, ...report }) };
  }
  const lines = report.spans.map((span) => `${span.label}  ${span.start}s – ${span.end}s  (${Math.round((span.end - span.start) * 1000) / 1000}s)`);
  const snap = report.snap === undefined ? '' : `\nSnapped ${report.snap.snapped} boundar${report.snap.snapped === 1 ? 'y' : 'ies'} to ${report.snap.reference} (median shift ${report.snap.medianShiftMs ?? 0} ms)`;
  return { project: store.read(), note: '', raw: `${lines.join('\n')}\n${report.spans.length} section${report.spans.length === 1 ? '' : 's'}${snap}\n` };
}

/** `audio-analyze` prints tempo, beats, onsets, sections and loudness for one file. */
export async function audioAnalyzeCommand(context: CommandContext): Promise<CommandResult> {
  const { store, parsed } = context;
  const raw = value(parsed, 'file');
  if (raw === undefined) throw new UsageError('audio-analyze needs --file <audio|video>');
  const file = resolve(store.dir, raw);
  const report = await analyzeAudio(file, {
    ...(value(parsed, 'min-length') === undefined ? {} : { minSeconds: number(parsed, 'min-length') }),
    snap: !parsed.switches.has('no-snap'),
  });
  if (parsed.switches.has('json')) return { project: store.read(), note: '', raw: JSON.stringify({ ok: true, ...report }) };
  const lines = [
    `Duration ${report.duration}s · tempo ${report.bpm === null ? 'none' : `${report.bpm} BPM`} · ${report.beats.length} beats · ${report.onsets.length} onsets`,
    `Loudness: peak ${report.loudness.peakDb} dB, RMS ${report.loudness.rmsDb} dB, crest ${report.loudness.crestDb} dB`,
    `Sections: ${report.sections.map((span) => `${span.label} ${span.start}-${span.end}s`).join(', ')}`,
  ];
  return { project: store.read(), note: '', raw: `${lines.join('\n')}\n` };
}

/** `rhythm` reports beats with a confidence, downbeats with a meter, and a tempo value plus curve. */
export async function rhythmCommand(context: CommandContext): Promise<CommandResult> {
  const { store, parsed } = context;
  const raw = value(parsed, 'file');
  if (raw === undefined) throw new UsageError('rhythm needs --file <audio|video>');
  const file = resolve(store.dir, raw);
  const start = value(parsed, 'start') === undefined ? undefined : number(parsed, 'start');
  const end = value(parsed, 'end') === undefined ? undefined : number(parsed, 'end');
  if (start !== undefined && end !== undefined && end <= start) {
    throw new XuemintError('INVALID_ARGS', '--end must be greater than --start.', { start, end });
  }
  const report = await analyzeRhythm(file, {
    ...(start === undefined ? {} : { start }),
    ...(end === undefined ? {} : { end }),
  });
  if (parsed.switches.has('json')) return { project: store.read(), note: '', raw: JSON.stringify({ ok: true, file: raw, ...report }) };
  const lines = [
    report.bpm === null
      ? `Tempo: none (${report.beats.reason ?? 'no steady beat'})`
      : `Tempo: ${report.bpm} BPM${report.beats.confidence === undefined ? '' : ` (confidence ${report.beats.confidence})`}`,
    report.beats.times.length > 0 ? `Beats: ${report.beats.times.join(', ')}` : 'Beats: none',
    report.downbeats.times.length > 0
      ? `Downbeats (${report.downbeats.meter ?? '?'} beats per bar): ${report.downbeats.times.join(', ')}`
      : 'Downbeats: none',
    report.tempo.curve.length > 0 ? `Tempo curve: ${report.tempo.curve.map((point) => `${point.t}s ${point.bpm}`).join(', ')}` : 'Tempo curve: none',
  ];
  return { project: store.read(), note: '', raw: `${lines.join('\n')}\n` };
}

/** `normalize-audio` measures a clip's played window and writes the volume that hits a LUFS target or matches a reference clip. */
export async function normalizeAudioCommand(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed } = context;
  const clipId = value(parsed, 'clip');
  if (clipId === undefined) throw new UsageError('normalize-audio needs --clip <clipId>');
  const project = store.read();
  const clip = project.tracks.flatMap((track) => track.clips).find((candidate) => candidate.id === clipId);
  if (clip === undefined) throw new XuemintError('CLIP_NOT_FOUND', `No clip ${clipId} in this project.`, { clipId });
  if (clip.assetId === null) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clipId} plays no media asset; normalize-audio needs a clip with sound.`, { clipId });
  }
  const asset = project.assets.find((candidate) => candidate.id === clip.assetId);
  if (asset === undefined) {
    throw new XuemintError('ASSET_NOT_FOUND', `Clip ${clipId} points at missing asset ${clip.assetId}.`, { clipId, assetId: clip.assetId });
  }
  const target: NormalizationTrack = {
    id: clip.id,
    volume: clip.volume,
    ...(await measureLoudness(resolve(store.dir, asset.path), { start: clip.in, end: clip.in + clip.duration * clip.speed })),
  };
  const lufsRaw = value(parsed, 'lufs');
  const referenceId = value(parsed, 'reference');
  if (lufsRaw !== undefined && referenceId !== undefined) throw new UsageError('pass --lufs or --reference, not both');
  const tolerance = value(parsed, 'tolerance') === undefined ? 0.5 : number(parsed, 'tolerance');
  if (!(tolerance >= 0)) throw new UsageError('--tolerance must be a non-negative number');
  let mode: 'absolute' | 'reference';
  let plan: ReturnType<typeof absoluteLoudnessPlan> | ReturnType<typeof audioNormalizationPlan>;
  let outcome: string;
  if (referenceId !== undefined) {
    if (referenceId === clipId) throw new XuemintError('INVALID_ARGS', 'Reference and target must be different clips.', { clipId });
    const refClip = project.tracks.flatMap((track) => track.clips).find((candidate) => candidate.id === referenceId);
    if (refClip === undefined) throw new XuemintError('CLIP_NOT_FOUND', `No clip ${referenceId} in this project.`, { clipId: referenceId });
    if (refClip.assetId === null) {
      throw new XuemintError('INVALID_ARGS', `Clip ${referenceId} plays no media asset; normalize-audio needs a reference with sound.`, { clipId: referenceId });
    }
    const refAsset = project.assets.find((candidate) => candidate.id === refClip.assetId);
    if (refAsset === undefined) {
      throw new XuemintError('ASSET_NOT_FOUND', `Clip ${referenceId} points at missing asset ${refClip.assetId}.`, { clipId: referenceId, assetId: refClip.assetId });
    }
    const reference: NormalizationTrack = {
      id: refClip.id,
      volume: refClip.volume,
      ...(await measureLoudness(resolve(store.dir, refAsset.path), { start: refClip.in, end: refClip.in + refClip.duration * refClip.speed })),
    };
    const refPlan = audioNormalizationPlan(reference, target);
    plan = refPlan;
    mode = 'reference';
    outcome = Math.abs(refPlan.changeDb) > tolerance ? 'change' : Math.abs(refPlan.projectedLufs - refPlan.referenceLufs) <= tolerance ? 'matched' : 'held';
  } else {
    const lufs = lufsRaw === undefined ? DEFAULT_TARGET_LUFS : number(parsed, 'lufs');
    if (!(lufs < 0)) throw new UsageError('--lufs must be a negative number');
    const absPlan = absoluteLoudnessPlan(target, lufs);
    plan = absPlan;
    mode = 'absolute';
    outcome = absoluteOutcome(absPlan, tolerance);
  }
  const volume = Math.min(4, Math.max(0, Math.round(plan.volume * 10000) / 10000));
  const dryRun = parsed.switches.has('dry-run');
  const applied = !dryRun && outcome !== 'matched';
  let resultProject = project;
  if (applied) {
    const result = await store.apply({ author, ops: [{ op: 'clip.update', args: { clipId, volume } }] });
    resultProject = result.project;
  }
  const report = {
    ok: true,
    mode,
    clipId,
    ...plan,
    volume,
    applied,
    outcome,
    tolerance,
    revision: resultProject.revision,
  };
  if (parsed.switches.has('json')) return { project: resultProject, note: '', raw: JSON.stringify(report) };
  const gain = `${plan.gainDb >= 0 ? '+' : ''}${plan.gainDb.toFixed(2)} dB`;
  const limited = plan.limitedBy === null ? '' : ` (limited by ${plan.limitedBy})`;
  return {
    project: resultProject,
    note: applied
      ? `Set ${clipId} volume to ${volume} (${gain})${limited}: projected ${plan.projectedLufs.toFixed(1)} LUFS, true peak ${plan.projectedTruePeakDbfs.toFixed(1)} dBFS.`
      : `${clipId} is already within ${tolerance} LU of its target (${plan.projectedLufs.toFixed(1)} LUFS); nothing written.`,
  };
}
