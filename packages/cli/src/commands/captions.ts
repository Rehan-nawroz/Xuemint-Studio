import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { captionImportOps } from '@xuemint/core';
import { detectSilences, transcribe, type TranscribeEngine } from '@xuemint/render';
import { XuemintError, parseSrt, parseTranscript, parseVtt, recutRanges, type CaptionCue } from '@xuemint/schema';
import { UsageError, number, value } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

function projectFile(context: CommandContext, flag: string): string {
  const raw = value(context.parsed, flag);
  if (raw === undefined) throw new UsageError(`${context.parsed.verb} needs --${flag} <file>`);
  return resolve(context.store.dir, raw);
}

function parseCueFile(text: string, extension: string): CaptionCue[] {
  const ext = extension.toLowerCase();
  if (ext === '.json') return parseTranscript(JSON.parse(text) as unknown);
  if (ext === '.vtt') return parseVtt(text);
  if (ext === '.srt') return parseSrt(text);
  const trimmed = text.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return parseTranscript(JSON.parse(trimmed) as unknown);
  if (trimmed.startsWith('WEBVTT')) return parseVtt(trimmed);
  return parseSrt(trimmed);
}

function parseCommandArgs(raw: string | undefined): string[] | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (trimmed.startsWith('[')) {
    const parsed = JSON.parse(trimmed) as unknown;
    if (!Array.isArray(parsed) || parsed.some((entry) => typeof entry !== 'string')) {
      throw new UsageError('--command-args must be a JSON array of strings or a space-separated list');
    }
    return parsed as string[];
  }
  return trimmed.split(/\s+/).filter((part) => part !== '');
}

const ENGINES: readonly TranscribeEngine[] = ['ffmpeg', 'whisper', 'whisper-cli', 'command'];

/**
 * Captions: `import` turns an SRT, WebVTT or transcript JSON file into caption clips on a
 * caption track; `transcribe` runs local speech-to-text (ffmpeg whisper, whisper, whisper-cli or
 * an external command) and places the cues, optionally writing an SRT/VTT sidecar.
 */
export async function captionsCommand(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed, io } = context;
  const action = parsed.positionals[1];
  const project = store.read();
  const at = number(parsed, 'at', 0);
  const maxChars = value(parsed, 'max-chars') === undefined ? undefined : number(parsed, 'max-chars');
  const maxDuration = value(parsed, 'max-duration') === undefined ? undefined : number(parsed, 'max-duration');
  const trackId = value(parsed, 'track');
  const style = value(parsed, 'style');
  const replace = parsed.switches.has('replace');
  if (action === 'import') {
    const file = projectFile(context, 'file');
    const text = readFileSync(file, 'utf8');
    let cues: CaptionCue[];
    try {
      cues = parseCueFile(text, file.slice(file.lastIndexOf('.')));
    } catch (error) {
      if (error instanceof XuemintError) throw error;
      throw new XuemintError('INVALID_ARGS', `Could not parse captions from ${file}: ${error instanceof Error ? error.message : String(error)}`, { file });
    }
    const imported = captionImportOps(project, cues, {
      at,
      replace,
      ...(trackId === undefined ? {} : { trackId }),
      ...(style === undefined ? {} : { style }),
      ...(maxChars === undefined ? {} : { maxChars }),
      ...(maxDuration === undefined ? {} : { maxDuration }),
    });
    const result = await store.apply({ author, ops: imported.ops });
    const report = {
      ok: true,
      action: 'import',
      trackId: imported.trackId,
      cues: imported.cues.length,
      clipIds: imported.clipIds,
      revision: result.project.revision,
    };
    if (parsed.switches.has('json')) return { project: result.project, note: '', raw: JSON.stringify(report) };
    return { project: result.project, note: `Imported ${imported.cues.length} caption cue${imported.cues.length === 1 ? '' : 's'} onto ${imported.trackId}.` };
  }
  if (action === 'transcribe') {
    const file = projectFile(context, 'file');
    const engineRaw = value(parsed, 'engine') ?? 'auto';
    if (engineRaw !== 'auto' && !(ENGINES as readonly string[]).includes(engineRaw)) {
      throw new UsageError(`--engine must be auto, ${ENGINES.join(', ')}`);
    }
    const language = value(parsed, 'language');
    const model = value(parsed, 'model');
    const command = value(parsed, 'command');
    const commandArgs = parseCommandArgs(value(parsed, 'command-args'));
    const transcript = await transcribe({
      file,
      engine: engineRaw as 'auto' | TranscribeEngine,
      ...(language === undefined ? {} : { language }),
      ...(model === undefined ? {} : { model }),
      ...(command === undefined ? {} : { command }),
      ...(commandArgs === undefined ? {} : { commandArgs }),
    });
    const imported = captionImportOps(project, transcript.cues, {
      at,
      replace,
      ...(trackId === undefined ? {} : { trackId }),
      ...(style === undefined ? {} : { style }),
      ...(maxChars === undefined ? {} : { maxChars }),
      ...(maxDuration === undefined ? {} : { maxDuration }),
    });
    const result = await store.apply({ author, ops: imported.ops });
    const out = value(parsed, 'out');
    let written: string | undefined;
    if (out !== undefined) {
      const target = resolve(store.dir, out);
      const format = value(parsed, 'format') ?? (target.toLowerCase().endsWith('.vtt') ? 'vtt' : 'srt');
      if (format !== 'srt' && format !== 'vtt') throw new UsageError(`--format must be srt or vtt, not "${format}"`);
      writeFileSync(target, format === 'vtt' ? transcript.vtt : transcript.srt, 'utf8');
      written = out;
    }
    const report = {
      ok: true,
      action: 'transcribe',
      engine: transcript.engine,
      language: transcript.language,
      trackId: imported.trackId,
      cues: imported.cues.length,
      clipIds: imported.clipIds,
      ...(written === undefined ? {} : { written }),
      revision: result.project.revision,
    };
    if (parsed.switches.has('json')) return { project: result.project, note: '', raw: JSON.stringify(report) };
    return {
      project: result.project,
      note: `Transcribed ${imported.cues.length} caption cue${imported.cues.length === 1 ? '' : 's'} with ${transcript.engine} onto ${imported.trackId}${written === undefined ? '' : `; wrote ${written}`}.`,
    };
  }
  throw new UsageError(
    'captions takes import or transcribe: xuemint captions <dir> import --file <captions.srt|vtt|json> [--track <id>] [--replace] [--style caption-clean] [--at 0] [--max-chars 42] [--max-duration 4] [--json] | captions <dir> transcribe --file <audio|video> [--language en] [--model <ggml.bin>] [--engine auto|ffmpeg|whisper|whisper-cli|command] [--command <program>] [--command-args "<args>"] [--out <file.srt|vtt>] [--track <id>] [--replace] [--style ...] [--json]',
  );
}

/**
 * `recut` removes long pauses from a clip: detects silences in its source audio, keeps the
 * stretches between them with padding, and replaces the clip with the kept pieces joined end to
 * end (rippling later clips earlier).
 */
export async function recutCommand(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed, io } = context;
  const clipId = value(parsed, 'clip');
  if (clipId === undefined) throw new UsageError('recut needs --clip <clipId>');
  const project = store.read();
  const track = project.tracks.find((candidate) => candidate.clips.some((clip) => clip.id === clipId));
  const clip = track?.clips.find((candidate) => candidate.id === clipId);
  if (track === undefined || clip === undefined) {
    throw new XuemintError('CLIP_NOT_FOUND', `No clip ${clipId} in this project.`, { clipId });
  }
  if (clip.assetId === null) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clipId} plays no media asset; recut needs a clip with sound.`, { clipId });
  }
  const asset = project.assets.find((candidate) => candidate.id === clip.assetId);
  if (asset === undefined) {
    throw new XuemintError('ASSET_NOT_FOUND', `Clip ${clipId} points at missing asset ${clip.assetId}.`, { clipId, assetId: clip.assetId });
  }
  const minPause = number(parsed, 'min-pause', 0.6);
  const padding = number(parsed, 'padding', 0.08);
  const noiseDb = number(parsed, 'noise', -35);
  const speed = clip.speed;
  const sourceStart = clip.in;
  const sourceEnd = clip.in + clip.duration * speed;
  const silences = await detectSilences(resolve(store.dir, asset.path), {
    minPause,
    noiseDb,
    start: sourceStart,
    end: sourceEnd,
  });
  const local = silences.map((span) => ({ start: (span.start - sourceStart) / speed, end: (span.end - sourceStart) / speed }));
  const ranges = recutRanges(local, clip.duration, { minPause, padding });
  const kept = ranges.reduce((total, range) => total + (range.end - range.start), 0);
  const removed = Math.max(0, clip.duration - kept);
  const pauses = local.filter((span) => span.end - span.start >= minPause);
  if (removed <= 1e-3) {
    const report = { ok: true, clipId, removed: 0, ranges, pauses: pauses.length, applied: false, revision: project.revision };
    if (parsed.switches.has('json')) return { project, note: '', raw: JSON.stringify(report) };
    return { project, note: `No pauses longer than ${minPause}s in ${clipId}; nothing to recut.` };
  }
  if (parsed.switches.has('dry-run')) {
    const report = { ok: true, clipId, removed: Math.round(removed * 1000) / 1000, ranges, pauses: pauses.length, applied: false, revision: project.revision };
    if (parsed.switches.has('json')) return { project, note: '', raw: JSON.stringify(report) };
    return {
      project,
      note: `Would remove ${report.removed}s from ${clipId} (${pauses.length} pause${pauses.length === 1 ? '' : 's'}): ${ranges.map((range) => `${range.start}-${range.end}s`).join(', ')}.`,
    };
  }
  const result = await store.apply({
    author,
    ops: [{ op: 'clip.recut', args: { clipId, ranges, ripple: !parsed.switches.has('no-ripple') } }],
  });
  const after = result.project.tracks.find((candidate) => candidate.id === track.id);
  const pieces = (after?.clips ?? [])
    .filter((candidate) => candidate.start >= clip.start - 1e-6 && candidate.start < clip.start + kept - 1e-6)
    .map((candidate) => candidate.id);
  const report = {
    ok: true,
    clipId,
    removed: Math.round(removed * 1000) / 1000,
    kept: Math.round(kept * 1000) / 1000,
    ranges,
    pauses: pauses.length,
    pieces,
    applied: true,
    revision: result.project.revision,
  };
  if (parsed.switches.has('json')) return { project: result.project, note: '', raw: JSON.stringify(report) };
  return {
    project: result.project,
    note: `Removed ${report.removed}s from ${clipId} (${pauses.length} pause${pauses.length === 1 ? '' : 's'}); ${pieces.length} piece${pieces.length === 1 ? '' : 's'} left.`,
  };
}
