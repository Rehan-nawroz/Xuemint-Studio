import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  applyBatchVariables,
  EXR_BIT_DEPTHS,
  EXR_COMPRESSIONS,
  EXPORT_FORMATS,
  EXPORT_TEMPLATE_IDS,
  findExportTemplate,
  isExportFormat,
  isPulldownCadence,
  renderWorkersProblem,
  variablesPayloadProblem,
  type ExrBitDepth,
  type ExrCompression,
  type ExportCrop,
  type ExportFormat,
  type ExportResize,
  type ExportTemplate,
  type FilmRange,
  type PulldownCadence,
} from '@xuemint/schema';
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
  const templateRaw = value(parsed, 'template');
  let template: ExportTemplate | undefined;
  if (templateRaw !== undefined) {
    template = findExportTemplate(templateRaw);
    if (template === undefined) {
      throw new UsageError(`unknown export template "${templateRaw}"; use ${EXPORT_TEMPLATE_IDS.join(', ')}`);
    }
  }
  const formatRaw = value(parsed, 'format');
  let format: ExportFormat | undefined;
  if (formatRaw !== undefined) {
    if (!isExportFormat(formatRaw)) {
      throw new UsageError(`unknown format "${formatRaw}"; use ${EXPORT_FORMATS.join(', ')}`);
    }
    format = formatRaw;
  } else if (template !== undefined) {
    format = template.format;
  }
  /* A template's alpha and EXR defaults only carry over while its format is kept; an explicit
     format override starts from that format's own defaults. */
  const templateDefaults = template !== undefined && format === template.format ? template : undefined;
  const alpha = parsed.switches.has('alpha') ? true : templateDefaults?.alpha;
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
  const pulldownRaw = value(parsed, 'pulldown');
  let pulldown: PulldownCadence | undefined;
  if (pulldownRaw !== undefined) {
    if (!isPulldownCadence(pulldownRaw)) throw new UsageError(`--pulldown must be off, wwssw or wssww, not "${pulldownRaw}"`);
    pulldown = pulldownRaw;
  }
  const cropRaw = value(parsed, 'crop');
  let crop: ExportCrop | undefined;
  if (cropRaw !== undefined) {
    const match = /^(\d+),(\d+),(\d+),(\d+)$/.exec(cropRaw);
    if (!match) throw new UsageError(`--crop must be x,y,width,height in pixels, not "${cropRaw}"`);
    crop = { x: Number(match[1]), y: Number(match[2]), width: Number(match[3]), height: Number(match[4]) };
  }
  const resizeRaw = value(parsed, 'resize');
  let resize: ExportResize | undefined;
  if (resizeRaw !== undefined) {
    const match = /^(\d+)x(\d+)$/.exec(resizeRaw);
    if (!match) throw new UsageError(`--resize must be WIDTHxHEIGHT in pixels, not "${resizeRaw}"`);
    resize = { width: Number(match[1]), height: Number(match[2]) };
  }
  const exrCompressionRaw = value(parsed, 'exr-compression');
  let exrCompression: ExrCompression | undefined = templateDefaults?.exrCompression;
  if (exrCompressionRaw !== undefined) {
    if (!(EXR_COMPRESSIONS as readonly string[]).includes(exrCompressionRaw)) {
      throw new UsageError(`--exr-compression must be ${EXR_COMPRESSIONS.join(', ')}, not "${exrCompressionRaw}"`);
    }
    exrCompression = exrCompressionRaw as ExrCompression;
  }
  const exrBitDepthRaw = value(parsed, 'exr-bit-depth');
  let exrBitDepth: ExrBitDepth | undefined = templateDefaults?.exrBitDepth;
  if (exrBitDepthRaw !== undefined) {
    if (!(EXR_BIT_DEPTHS as readonly string[]).includes(exrBitDepthRaw)) {
      throw new UsageError(`--exr-bit-depth must be ${EXR_BIT_DEPTHS.join(', ')}, not "${exrBitDepthRaw}"`);
    }
    exrBitDepth = exrBitDepthRaw as ExrBitDepth;
  }
  const postRaw = value(parsed, 'post-render');
  const postRender =
    postRaw === undefined
      ? undefined
      : { command: postRaw, args: (value(parsed, 'post-render-args') ?? '').split(' ').filter((part) => part !== '') };
  const logRaw = value(parsed, 'log');
  const logPath = logRaw === undefined ? undefined : resolve(io.cwd, logRaw);
  const variablesRaw = value(parsed, 'variables');
  const variablesFile = value(parsed, 'variables-file');
  if (variablesRaw !== undefined && variablesFile !== undefined) {
    throw new UsageError('pass either --variables or --variables-file, not both');
  }
  let variables: Record<string, unknown> | undefined;
  if (variablesRaw !== undefined || variablesFile !== undefined) {
    let text = variablesRaw;
    if (variablesFile !== undefined) {
      try {
        text = readFileSync(resolve(io.cwd, variablesFile), 'utf8');
      } catch {
        throw new UsageError(`cannot read variables file "${variablesFile}"`);
      }
    }
    let parsedVariables: unknown;
    try {
      parsedVariables = JSON.parse(text!);
    } catch {
      throw new UsageError('--variables must be a JSON object, for example \'{"title":"Hello"}\'');
    }
    const problem = variablesPayloadProblem(parsedVariables);
    if (problem !== null) throw new UsageError(problem);
    variables = parsedVariables as Record<string, unknown>;
  }
  const hasDeclaredVariables = (project.variables?.length ?? 0) > 0;
  const renderInput =
    variables === undefined && !hasDeclaredVariables
      ? project
      : applyBatchVariables(project, variables ?? {}, { strict: parsed.switches.has('strict-variables') }).project;
  const pluginRoot = resolve(io.cwd, value(parsed, 'root') ?? '.');  const vfxPlugins = vfxRegistry(await new PluginHost({ root: pluginRoot }).vfx());
  const rendered = await renderProject(renderInput, {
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
    ...(pulldown === undefined ? {} : { pulldown }),
    ...(crop === undefined ? {} : { crop }),
    ...(resize === undefined ? {} : { resize }),
    ...(exrCompression === undefined ? {} : { exrCompression }),
    ...(exrBitDepth === undefined ? {} : { exrBitDepth }),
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
