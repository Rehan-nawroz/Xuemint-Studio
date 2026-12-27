import { resolve } from 'node:path';
import { detectBeats } from '@xuemint/render';
import { XuemintError } from '@xuemint/schema';
import { UsageError, number, value } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

/**
 * Detect the tempo, beat grid and onsets of an audio or video file so a cut list can snap to
 * the beat. Read-only unless --store (with --asset): then the analysis and a normalised energy
 * envelope are saved on the project for audio-driven links. Prints JSON or a compact summary on
 * the source clock.
 */
export async function beatsCommand(context: CommandContext): Promise<CommandResult> {
  const { project, parsed, store, author } = context;
  const fileRaw = value(parsed, 'file');
  const assetId = value(parsed, 'asset');
  const storeAnalysis = parsed.switches.has('store');
  if (fileRaw !== undefined && assetId !== undefined) {
    throw new UsageError('beats takes --file or --asset, not both');
  }
  if (fileRaw === undefined && assetId === undefined) {
    throw new UsageError('beats needs --file <audio or video> or --asset <asset id> (relative to the project directory or absolute)');
  }
  if (storeAnalysis && assetId === undefined) {
    throw new UsageError('beats --store needs --asset <asset id> (the analysis is saved per asset)');
  }
  const start = value(parsed, 'start') === undefined ? undefined : number(parsed, 'start');
  const end = value(parsed, 'end') === undefined ? undefined : number(parsed, 'end');
  let file: string;
  let label: string;
  if (assetId !== undefined) {
    const asset = project.assets.find((candidate) => candidate.id === assetId);
    if (asset === undefined) {
      throw new XuemintError('ASSET_NOT_FOUND', `No asset ${assetId} in this project.`, { assetId });
    }
    if (asset.kind === 'image' || (asset.kind === 'video' && asset.hasAudio !== true)) {
      throw new XuemintError('INVALID_ARGS', `Asset ${assetId} has no sound to analyse.`, { assetId });
    }
    file = resolve(store.dir, asset.path);
    label = asset.path;
  } else {
    file = resolve(store.dir, fileRaw!);
    label = fileRaw!;
  }
  const report = await detectBeats({
    file,
    ...(start === undefined ? {} : { start }),
    ...(end === undefined ? {} : { end }),
    ...(storeAnalysis ? { energy: true } : {}),
  });
  let revision = project.revision;
  if (storeAnalysis) {
    const outcome = await store.apply({
      author,
      ops: [
        {
          op: 'audio.analyze',
          args: {
            assetId: assetId!,
            bpm: report.bpm,
            beatInterval: report.beatInterval,
            beats: report.beats,
            onsets: report.onsets,
            energy: report.energy ?? null,
          },
        },
      ],
    });
    revision = outcome.project.revision;
  }

  if (parsed.switches.has('json')) {
    return {
      project,
      note: '',
      raw: JSON.stringify({
        ok: true,
        file: label,
        ...(assetId === undefined ? {} : { asset: assetId }),
        ...report,
        ...(storeAnalysis ? { stored: true, revision } : {}),
      }),
    };
  }

  const ms = (seconds: number): string => `${Number(seconds.toFixed(3))}s`;
  const lines: string[] = [];
  if (report.bpm === null) {
    lines.push(
      `Beats: no steady pulse in ${ms(report.start)}..${ms(report.end)} (${report.beats.length} beats, ${report.onsets.length} onsets)`,
    );
  } else {
    lines.push(
      `Beats: ${report.bpm} BPM (${report.beatInterval ?? 60 / report.bpm}s per beat), ${report.beats.length} beats, ${report.onsets.length} onsets over ${ms(report.start)}..${ms(report.end)}`,
    );
    if (report.beats.length > 0) lines.push(`Beat times: ${report.beats.map((time) => Number(time.toFixed(3))).join(', ')}`);
  }
  if (report.onsets.length > 0) {
    lines.push(`Onsets: ${report.onsets.map((time) => Number(time.toFixed(3))).join(', ')}`);
  }
  if (storeAnalysis) {
    const energy = report.energy;
    lines.push(
      `Stored on ${assetId}: ${energy === undefined ? 'no energy envelope' : `energy ${energy.values.length}@${energy.hop}s`} — audio-driven links can read it (source kind "audio", see \`xuemint ops\`).`,
    );
  }
  /* Point at the marker path: the same times become snap targets for clip.add/move/trim. */
  if (report.beats.length > 0 || report.onsets.length > 0) {
    lines.push('Snap cuts to these: apply marker.fromBeats {beats}, then clip.add/clip.move/clip.trim with snap "beat" (see `xuemint ops`).');
  }
  return { project, note: '', raw: lines.join('\n') };
}
