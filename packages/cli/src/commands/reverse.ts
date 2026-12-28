import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderReverseMarkdown, renderStyleMarkdown, reversePlan, styleSample } from '@xuemint/render';
import { UsageError, number, value } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

function referenceFile(context: CommandContext): string {
  const raw = value(context.parsed, 'file');
  if (raw === undefined) throw new UsageError(`${context.parsed.verb} needs --file <video> (relative to the project directory or absolute)`);
  return resolve(context.store.dir, raw);
}

/**
 * `reverse` analyses a reference video into a rebuild plan (canvas, cuts, shots, look, palette,
 * audio beats) and optionally writes REVERSE.md into the project directory.
 */
export async function reverseCommand(context: CommandContext): Promise<CommandResult> {
  const { store, parsed, io } = context;
  const file = referenceFile(context);
  const plan = await reversePlan(file, {
    ...(value(parsed, 'fps') === undefined ? {} : { fps: number(parsed, 'fps') }),
    ...(value(parsed, 'threshold') === undefined ? {} : { threshold: number(parsed, 'threshold') }),
    ...(value(parsed, 'colors') === undefined ? {} : { paletteColors: number(parsed, 'colors') }),
  });
  const markdown = renderReverseMarkdown(plan);
  if (parsed.switches.has('write')) writeFileSync(resolve(store.dir, 'REVERSE.md'), markdown, 'utf8');
  if (parsed.switches.has('json')) {
    return { project: store.read(), note: '', raw: JSON.stringify({ ok: true, ...plan, ...(parsed.switches.has('write') ? { written: 'REVERSE.md' } : {}) }) };
  }
  const lines = [
    `Reference ${plan.probe.width}x${plan.probe.height} @ ${plan.probe.fps} fps, ${plan.probe.duration}s (${plan.probe.frames} frames)${plan.probe.audio ? ', with audio' : ', no audio'}`,
    `Shots: ${plan.shots.length} (${plan.cuts.length} cut${plan.cuts.length === 1 ? '' : 's'})`,
    `Look: luma ${plan.look.luma}, contrast ${plan.look.contrast}, saturation ${plan.look.saturation}, bw ${plan.look.bwShare}, warmth ${plan.look.warmth}`,
    `Palette: ${plan.palette.map((color) => `${color.hex} ${Math.round(color.share * 100)}%`).join(', ') || 'none'}`,
    ...(plan.audio === null ? [] : [`Audio: ${plan.audio.bpm === null ? 'no steady pulse' : `${plan.audio.bpm} BPM`}, ${plan.audio.beats.length} beats`]),
    `Start with: xuemint new <dir> --size ${plan.probe.width}x${plan.probe.height} --fps ${plan.probe.fps}`,
    ...(parsed.switches.has('write') ? ['Wrote REVERSE.md'] : []),
  ];
  return { project: store.read(), note: '', raw: `${lines.join('\n')}\n` };
}

/**
 * `style-sample` samples a reference video's style — pacing, look, palette, audio tempo and
 * beat alignment — and suggests registry entries for a new episode; `--write` saves STYLE.md.
 */
export async function styleSampleCommand(context: CommandContext): Promise<CommandResult> {
  const { store, parsed } = context;
  const file = referenceFile(context);
  const sheet = await styleSample(file, {
    ...(value(parsed, 'fps') === undefined ? {} : { fps: number(parsed, 'fps') }),
    ...(value(parsed, 'threshold') === undefined ? {} : { threshold: number(parsed, 'threshold') }),
    ...(value(parsed, 'colors') === undefined ? {} : { paletteColors: number(parsed, 'colors') }),
  });
  if (parsed.switches.has('write')) writeFileSync(resolve(store.dir, 'STYLE.md'), sheet.markdown, 'utf8');
  if (parsed.switches.has('json')) {
    const { markdown: _markdown, ...data } = sheet;
    return { project: store.read(), note: '', raw: JSON.stringify({ ok: true, ...data, ...(parsed.switches.has('write') ? { written: 'STYLE.md' } : {}) }) };
  }
  const lines = [
    `Style of ${sheet.probe.width}x${sheet.probe.height} @ ${sheet.probe.fps} fps, ${sheet.probe.duration}s`,
    `Pacing: ${sheet.pacing.shots} shots, average ${sheet.pacing.averageShot}s, ${sheet.pacing.cutsPerMinute} cuts/min`,
    `Look: luma ${sheet.look.luma}, contrast ${sheet.look.contrast}, saturation ${sheet.look.saturation}, bw ${sheet.look.bwShare}, warmth ${sheet.look.warmth}`,
    `Palette: ${sheet.palette.map((color) => `${color.hex} ${Math.round(color.share * 100)}%`).join(', ') || 'none'}`,
    ...(sheet.audio === null ? [] : [`Audio: ${sheet.audio.bpm === null ? 'no steady pulse' : `${sheet.audio.bpm} BPM`}, ${sheet.audio.beatsOnCuts}/${sheet.pacing.cuts.length} cuts on beats`]),
    `Suggested registry: ${sheet.suggestions.registry.join(', ') || 'none'}`,
    ...sheet.suggestions.notes.map((note) => `Note: ${note}`),
    ...(parsed.switches.has('write') ? ['Wrote STYLE.md'] : []),
  ];
  return { project: store.read(), note: '', raw: `${lines.join('\n')}\n` };
}
