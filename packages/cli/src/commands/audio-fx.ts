import { resolve } from 'node:path';
import { ProjectStore, audioFxOps, carveOps } from '@xuemint/core';
import { analyzeAudio, detectSections, levellerKeyframes, levellerPoints, probeMedia } from '@xuemint/render';
import { AUDIO_FX_PRESETS, AUDIO_FX_PROFILES, XuemintError, findAudioFxProfile, type AudioFxProfileName } from '@xuemint/schema';
import { UsageError, number, value } from '../flags.js';
import { resolveAuthor, type CliIo } from '../run.js';
import type { ParsedArgs } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

const PROFILES: readonly AudioFxProfileName[] = ['voice', 'music', 'sfx'];

/**
 * `audio-fx list` prints the sound presets and profiles; `audio-fx apply <dir> <preset>` expands
 * a preset (optionally over a profile's defaults) into clip sound settings on the audio clips
 * or one clip.
 */
export async function audioFxCommand(parsed: ParsedArgs, io: CliIo, json: boolean): Promise<number> {
  const action = parsed.positionals[0];
  if (action === 'list') {
    if (json) {
      io.out(JSON.stringify({ ok: true, presets: AUDIO_FX_PRESETS, profiles: Object.values(AUDIO_FX_PROFILES) }));
      return 0;
    }
    for (const preset of AUDIO_FX_PRESETS) {
      io.out(`${preset.id}  ${preset.category}  ${preset.name}  ${preset.description}`);
    }
    io.out(`${AUDIO_FX_PRESETS.length} preset${AUDIO_FX_PRESETS.length === 1 ? '' : 's'}; profiles: ${PROFILES.join(', ')}`);
    return 0;
  }
  if (action === 'apply') {
    const dir = parsed.positionals[1];
    const presetId = parsed.positionals[2];
    if (dir === undefined || presetId === undefined) {
      throw new UsageError('audio-fx apply needs a project directory and a preset id: xuemint audio-fx apply ./film voice-clean --clip clp_1');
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
      const applied = audioFxOps(project, presetId, {
        ...(clipId === undefined ? {} : { clipId }),
        ...(profileRaw === undefined ? {} : { profile: profileRaw as AudioFxProfileName }),
      });
      const result = await store.apply({ author, ops: applied.ops });
      const report = {
        ok: true,
        preset: applied.preset.id,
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
    'audio-fx takes list or apply: xuemint audio-fx list [--json] | audio-fx apply <dir> <preset> [--clip <id>] [--profile voice|music|sfx] [--json]',
  );
}

/** `carve` ducks the music track(s) under the voice track with sidechain ducking. */
export async function carveCommand(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed } = context;
  const voiceTrackId = value(parsed, 'voice');
  if (voiceTrackId === undefined) throw new UsageError('carve needs --voice <trackId>');
  const musicTrackId = value(parsed, 'music');
  const project = store.read();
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
  return { project: store.read(), note: '', raw: `${lines.join('\n')}\n${report.spans.length} section${report.spans.length === 1 ? '' : 's'}\n` };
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
