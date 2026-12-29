import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { EXPORT_FORMATS, isExportFormat, renderWorkersProblem, type ExportFormat, type FilmRange } from '@xuemint/schema';
import { PluginHost, vfxRegistry } from '@xuemint/plugins';
import { PRESETS, renderProject, type FieldOrder, type PresetName } from '@xuemint/render';
import { UsageError, number, required, value } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

export async function renderCommand(context: CommandContext): Promise<CommandResult> {
  const { store, project, parsed, io } = context;
  const outPath = resolve(io.cwd, required(parsed, 'out'));
  const rangeRaw = value(parsed, 'range');
  let range: FilmRange | undefined;
  if (rangeRaw !== undefined) {
    const match = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(rangeRaw);
    if (!match) throw new UsageError(`--range must be <start:end> in seconds, not "${rangeRaw}"`);
    range = { start: Number(match[1]), end: Number(match[2]) };
  }
  const raw = value(parsed, 'preset');
  let preset: PresetName | undefined;
  if (raw !== undefined) {
    if (!Object.prototype.hasOwnProperty.call(PRESETS, raw)) {
      throw new UsageError(`unknown preset "${raw}"; use ${Object.keys(PRESETS).join(', ')}`);
    }
    preset = raw as PresetName;
  }
  const formatRaw = value(parsed, 'format');
  let format: ExportFormat | undefined;
  if (formatRaw !== undefined) {
    if (!isExportFormat(formatRaw)) {
      throw new UsageError(`unknown format "${formatRaw}"; use ${EXPORT_FORMATS.join(', ')}`);
    }
    format = formatRaw;
  }
  const alpha = parsed.switches.has('alpha') ? true : undefined;
  const loudness = value(parsed, 'loudness') === undefined ? undefined : number(parsed, 'loudness');
  const truePeak = value(parsed, 'true-peak') === undefined ? undefined : number(parsed, 'true-peak');
  const masterGain = value(parsed, 'master-gain') === undefined ? undefined : number(parsed, 'master-gain');
  const sampleRate = value(parsed, 'sample-rate') === undefined ? undefined : number(parsed, 'sample-rate');
  const loudnessRange = value(parsed, 'loudness-range') === undefined ? undefined : number(parsed, 'loudness-range');
  const workers = value(parsed, 'workers') === undefined ? undefined : number(parsed, 'workers');
  const compressorRaw = value(parsed, 'compressor');
  const compressorFile = value(parsed, 'compressor-file');
  if (compressorRaw !== undefined && compressorFile !== undefined) {
    throw new UsageError('pass either --compressor or --compressor-file, not both');
  }
  let compressor: unknown;
  if (compressorRaw !== undefined || compressorFile !== undefined) {
    let text = compressorRaw;
    if (compressorFile !== undefined) {
      try {
        text = readFileSync(resolve(io.cwd, compressorFile), 'utf8');
      } catch {
        throw new UsageError(`cannot read compressor file "${compressorFile}"`);
      }
    }
    try {
      compressor = JSON.parse(text!);
    } catch {
      throw new UsageError('--compressor must be JSON, for example \'{"threshold":-18,"ratio":4}\'');
    }
  }
  const workersError = renderWorkersProblem(workers);
  if (workersError !== null) throw new UsageError(workersError);
  const fieldsRaw = value(parsed, 'fields');
  let fields: FieldOrder | undefined;
  if (fieldsRaw !== undefined) {
    if (fieldsRaw !== 'progressive' && fieldsRaw !== 'upper' && fieldsRaw !== 'lower') {
      throw new UsageError('--fields must be progressive, upper or lower');
    }
    fields = fieldsRaw;
  }
  const postRaw = value(parsed, 'post-render');
  const postRender =
    postRaw === undefined
      ? undefined
      : { command: postRaw, args: (value(parsed, 'post-render-args') ?? '').split(' ').filter((part) => part !== '') };
  const logRaw = value(parsed, 'log');
  const logPath = logRaw === undefined ? undefined : resolve(io.cwd, logRaw);
  const pluginRoot = resolve(io.cwd, value(parsed, 'root') ?? '.');
  const vfxPlugins = vfxRegistry(await new PluginHost({ root: pluginRoot }).vfx());
  const rendered = await renderProject(project, {
    projectDir: store.dir,
    outPath,
    ...(preset === undefined ? {} : { preset }),
    ...(format === undefined ? {} : { format }),
    ...(alpha === undefined ? {} : { alpha }),
    ...(loudness === undefined ? {} : { loudness }),
    ...(truePeak === undefined ? {} : { truePeak }),
    ...(masterGain === undefined ? {} : { masterGain }),
    ...(sampleRate === undefined ? {} : { sampleRate }),
    ...(loudnessRange === undefined ? {} : { loudnessRange }),
    ...(compressor === undefined ? {} : { compressor: compressor as never }),
    ...(range === undefined ? {} : { range }),
    ...(workers === undefined ? {} : { workers }),
    cache: !parsed.switches.has('no-cache'),
    ...(parsed.switches.has('proxies') ? { proxies: true } : {}),
    ...(parsed.switches.has('hwaccel') ? { hwaccel: true } : {}),
    ...(parsed.switches.has('gpu') ? { gpu: true } : {}),
    ...(fields === undefined ? {} : { fields }),
    ...(postRender === undefined ? {} : { postRender }),
    ...(logPath === undefined ? {} : { logPath }),
    vfxPlugins,
  });
  const target = preset === undefined ? '' : ` at ${preset}`;
  const span = range === undefined ? '' : ` from ${range.start}s to ${range.end}s`;
  return {
    project,
    note: `Rendered ${rendered.frames} frames (${rendered.duration}s)${target}${span} to ${rendered.outPath}${rendered.cached === true ? ' (cached)' : ''}.`,
  };
}
