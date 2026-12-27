import { z } from 'zod';
import type { ExportFormat } from './export-format.js';

/**
 * Managed colour (A43): the project's working space (the colour space the grade runs in and the
 * timeline composite is built in), the delivery output space (sRGB, Rec.709, Rec.2020, Display P3,
 * HDR10 or HLG), 32-bit float processing and HDR10 static metadata. The schema holds the zscale
 * primaries/transfer/matrix names, the ffmpeg output colour tags and the validation so the
 * renderer, Studio route, Export panel, CLI and MCP tool all agree.
 */

/** Working spaces a project can grade in. */
export const COLOR_SPACES = ['srgb', 'rec709', 'rec2020', 'p3', 'acescg'] as const;

export type ColorSpace = (typeof COLOR_SPACES)[number];

/** Delivery spaces a render can target. */
export const COLOR_OUTPUTS = ['srgb', 'rec709', 'rec2020', 'p3', 'hdr10', 'hlg'] as const;

export type ColorOutput = (typeof COLOR_OUTPUTS)[number];

export type ColorSpaceSpec = {
  id: ColorSpace;
  /** Short technical name shown in tools and docs. */
  label: string;
  /** zscale primaries name. */
  primaries: string;
  /** zscale transfer name. */
  transfer: string;
};

export type ColorOutputSpec = {
  id: ColorOutput;
  label: string;
  /** zscale primaries name. */
  primaries: string;
  /** zscale transfer name. */
  transfer: string;
  /** zscale matrix name for YUV delivery. */
  matrix: string;
  /** zscale range name for YUV delivery. */
  range: 'limited' | 'full';
  /** True for HDR10 (PQ) and HLG: needs a 10-bit or 16-bit format and writes HDR metadata. */
  hdr: boolean;
  /** ffmpeg `-color_primaries` tag. */
  tagPrimaries: string;
  /** ffmpeg `-color_trc` tag. */
  tagTransfer: string;
  /** ffmpeg `-colorspace` tag. */
  tagMatrix: string;
  /** ffmpeg `-color_range` tag. */
  tagRange: 'tv' | 'pc';
};

export const COLOR_SPACE_SPECS: Record<ColorSpace, ColorSpaceSpec> = {
  srgb: { id: 'srgb', label: 'sRGB', primaries: 'bt709', transfer: 'iec61966-2-1' },
  rec709: { id: 'rec709', label: 'Rec.709', primaries: 'bt709', transfer: 'bt709' },
  rec2020: { id: 'rec2020', label: 'Rec.2020', primaries: 'bt2020', transfer: 'bt2020-10' },
  p3: { id: 'p3', label: 'Display P3', primaries: 'smpte432', transfer: 'iec61966-2-1' },
  acescg: { id: 'acescg', label: 'ACEScg', primaries: 'smpte428', transfer: 'linear' },
};

export const COLOR_OUTPUT_SPECS: Record<ColorOutput, ColorOutputSpec> = {
  srgb: {
    id: 'srgb',
    label: 'sRGB',
    primaries: 'bt709',
    transfer: 'iec61966-2-1',
    matrix: 'bt709',
    range: 'limited',
    hdr: false,
    tagPrimaries: 'bt709',
    tagTransfer: 'iec61966-2-1',
    tagMatrix: 'bt709',
    tagRange: 'tv',
  },
  rec709: {
    id: 'rec709',
    label: 'Rec.709',
    primaries: 'bt709',
    transfer: 'bt709',
    matrix: 'bt709',
    range: 'limited',
    hdr: false,
    tagPrimaries: 'bt709',
    tagTransfer: 'bt709',
    tagMatrix: 'bt709',
    tagRange: 'tv',
  },
  rec2020: {
    id: 'rec2020',
    label: 'Rec.2020',
    primaries: 'bt2020',
    transfer: 'bt2020-10',
    matrix: 'bt2020nc',
    range: 'limited',
    hdr: false,
    tagPrimaries: 'bt2020',
    tagTransfer: 'bt2020-10',
    tagMatrix: 'bt2020nc',
    tagRange: 'tv',
  },
  p3: {
    id: 'p3',
    label: 'Display P3',
    primaries: 'smpte432',
    transfer: 'iec61966-2-1',
    matrix: 'bt709',
    range: 'limited',
    hdr: false,
    tagPrimaries: 'smpte432',
    tagTransfer: 'iec61966-2-1',
    tagMatrix: 'bt709',
    tagRange: 'tv',
  },
  hdr10: {
    id: 'hdr10',
    label: 'HDR10 (PQ)',
    primaries: 'bt2020',
    transfer: 'smpte2084',
    matrix: 'bt2020nc',
    range: 'limited',
    hdr: true,
    tagPrimaries: 'bt2020',
    tagTransfer: 'smpte2084',
    tagMatrix: 'bt2020nc',
    tagRange: 'tv',
  },
  hlg: {
    id: 'hlg',
    label: 'HLG',
    primaries: 'bt2020',
    transfer: 'arib-std-b67',
    matrix: 'bt2020nc',
    range: 'limited',
    hdr: true,
    tagPrimaries: 'bt2020',
    tagTransfer: 'arib-std-b67',
    tagMatrix: 'bt2020nc',
    tagRange: 'tv',
  },
};

/** Default HDR10 mastering display: BT.2020 primaries, D65 white, 1000 nits peak, 0.0001 nits black. */
export const DEFAULT_MASTERING_DISPLAY = 'G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,1)';

/** `G(x,y)B(x,y)R(x,y)WP(x,y)L(max,min)` in 0.00001 chromaticity units and 0.0001 nit luminance units. */
export const MASTERING_DISPLAY = /^G\(\d+,\d+\)B\(\d+,\d+\)R\(\d+,\d+\)WP\(\d+,\d+\)L\(\d+,\d+\)$/;

export const COLOR_HDR_DEFAULTS = { maxCll: 1000, maxFall: 400, masteringDisplay: DEFAULT_MASTERING_DISPLAY } as const;

export const ColorHdrSchema = z
  .object({
    /** Maximum Content Light Level in nits (0..10000). */
    maxCll: z.number().int().min(0).max(10000).default(COLOR_HDR_DEFAULTS.maxCll),
    /** Maximum Frame-Average Light Level in nits (0..10000). */
    maxFall: z.number().int().min(0).max(10000).default(COLOR_HDR_DEFAULTS.maxFall),
    /** Mastering display primaries, white point and luminance range for the HDR10 SEI. */
    masteringDisplay: z.string().regex(MASTERING_DISPLAY).default(COLOR_HDR_DEFAULTS.masteringDisplay),
  })
  .strict();

export type ColorHdr = z.infer<typeof ColorHdrSchema>;

export const ColorSettingsSchema = z
  .object({
    /** The colour space the grade runs in and the timeline composite is built in. */
    workingSpace: z.enum(COLOR_SPACES).default('srgb'),
    /** The delivery colour space: the output transform converts working → output. */
    output: z.enum(COLOR_OUTPUTS).default('srgb'),
    /** True for 32-bit float processing: the grade and the output transform run in gbrapf32le and PNG/H.265/WebM outputs go 16-bit/10-bit. */
    float: z.boolean().default(false),
    /** HDR10/HLG static metadata written to the output. */
    hdr: ColorHdrSchema.default(COLOR_HDR_DEFAULTS),
  })
  .strict();

export type ColorSettings = z.infer<typeof ColorSettingsSchema>;

export const COLOR_DEFAULTS: ColorSettings = {
  workingSpace: 'srgb',
  output: 'srgb',
  float: false,
  hdr: { ...COLOR_HDR_DEFAULTS },
};

/** A partial colour update: any subset of the working space, output, float flag and HDR metadata. */
export const ColorHdrUpdateSchema = z
  .object({
    maxCll: z.number().int().min(0).max(10000).optional(),
    maxFall: z.number().int().min(0).max(10000).optional(),
    masteringDisplay: z.string().regex(MASTERING_DISPLAY).optional(),
  })
  .strict();

export const ColorSettingsUpdateSchema = z
  .object({
    workingSpace: z.enum(COLOR_SPACES).optional(),
    output: z.enum(COLOR_OUTPUTS).optional(),
    float: z.boolean().optional(),
    hdr: ColorHdrUpdateSchema.optional(),
  })
  .strict();

export type ColorSettingsUpdate = z.infer<typeof ColorSettingsUpdateSchema>;

/** Merge a partial colour update into the current settings and validate the result. */
export function mergeColor(current: ColorSettings, update: ColorSettingsUpdate): ColorSettings {
  return ColorSettingsSchema.parse({
    ...current,
    ...update,
    hdr: { ...current.hdr, ...(update.hdr ?? {}) },
  });
}

/** The working space's zscale details. */
export function colorSpaceSpec(space: ColorSpace): ColorSpaceSpec {
  return COLOR_SPACE_SPECS[space];
}

/** The output space's zscale details and ffmpeg tags. */
export function colorOutputSpec(output: ColorOutput): ColorOutputSpec {
  return COLOR_OUTPUT_SPECS[output];
}

/** True when the colour settings leave the renderer's default sRGB/Rec.709 8-bit pipeline untouched. */
export function isNeutralColor(color: ColorSettings): boolean {
  return color.workingSpace === 'srgb' && color.output === 'srgb' && !color.float;
}

/** True when the output space is HDR10 or HLG. */
export function colorHdrActive(color: ColorSettings): boolean {
  return COLOR_OUTPUT_SPECS[color.output].hdr;
}

/** True when the render processes in 32-bit float: the explicit flag or an HDR output (which needs >8-bit). */
export function colorFloat(color: ColorSettings): boolean {
  return color.float || COLOR_OUTPUT_SPECS[color.output].hdr;
}

/** Formats that can carry an HDR output (10-bit or 16-bit): H.265, ProRes, ProRes 4444, WebM VP9 and PNG. */
export const HDR_FORMATS: readonly ExportFormat[] = ['h265', 'prores', 'prores4444', 'webm', 'png'];

/** A plain-language problem with the colour settings for a delivery format, or null when they are valid. */
export function colorProblem(color: ColorSettings, format?: ExportFormat): string | null {
  if (COLOR_OUTPUT_SPECS[color.output].hdr && format !== undefined && !HDR_FORMATS.includes(format)) {
    return `Output ${color.output} needs a 10-bit or 16-bit format (${HDR_FORMATS.join(', ')}); format ${format} is 8-bit only.`;
  }
  return null;
}

/** ffmpeg output colour tags for the delivery space: `-color_primaries`, `-color_trc`, `-colorspace`, `-color_range`. */
export function colorOutputTags(color: ColorSettings): string[] {
  const out = COLOR_OUTPUT_SPECS[color.output];
  return ['-color_primaries', out.tagPrimaries, '-color_trc', out.tagTransfer, '-colorspace', out.tagMatrix, '-color_range', out.tagRange];
}

/** libx265 HDR parameters (mastering display, MaxCLL/MaxFALL, colour tags) for HDR10/HLG output, or null for SDR. */
export function x265HdrParams(color: ColorSettings): string | null {
  const out = COLOR_OUTPUT_SPECS[color.output];
  if (!out.hdr) return null;
  return [
    'hdr-opt=1',
    'repeat-headers=1',
    `colorprim=${out.tagPrimaries}`,
    `transfer=${out.tagTransfer}`,
    `colormatrix=${out.tagMatrix}`,
    `master-display=${color.hdr.masteringDisplay}`,
    `max-cll=${color.hdr.maxCll},${color.hdr.maxFall}`,
  ].join(':');
}

/** The zscale filter converting the sRGB source picture into a working space, or null for sRGB itself. */
export function colorInputFilter(working: ColorSpace): string | null {
  if (working === 'srgb') return null;
  const spec = COLOR_SPACE_SPECS[working];
  return `zscale=primariesin=bt709:transferin=iec61966-2-1:matrixin=gbr:rangein=full:primaries=${spec.primaries}:transfer=${spec.transfer}:matrix=gbr:range=full`;
}

/** The zscale filter converting a graded working-space picture back to sRGB for the composite, or null for sRGB itself. */
export function colorWorkingBackFilter(working: ColorSpace): string | null {
  if (working === 'srgb') return null;
  const spec = COLOR_SPACE_SPECS[working];
  return `zscale=primariesin=${spec.primaries}:transferin=${spec.transfer}:matrixin=gbr:rangein=full:primaries=bt709:transfer=iec61966-2-1:matrix=gbr:range=full`;
}

/** Everything the renderer needs to apply the managed pipeline for one render. */
export type ColorGradeSpec = {
  working: ColorSpaceSpec;
  output: ColorOutputSpec;
  /** True when the grade and the output transform run in 32-bit float (gbrapf32le). */
  float: boolean;
  /** True when the output pixel format is RGB (PNG), false for YUV video. */
  rgb: boolean;
};

/** The renderer's colour plan, or null when the colour settings are neutral (the default pipeline). */
export function colorGradeSpec(color: ColorSettings, rgb: boolean): ColorGradeSpec | null {
  if (isNeutralColor(color)) return null;
  return {
    working: COLOR_SPACE_SPECS[color.workingSpace],
    output: COLOR_OUTPUT_SPECS[color.output],
    float: colorFloat(color),
    rgb,
  };
}

/**
 * The zscale filter converting the sRGB composite to the delivery space (RGB for PNG, YUV
 * matrix/range for video). The grade already ran in the working space and returned to sRGB, so
 * the output transform starts from sRGB.
 */
export function colorOutputFilter(grade: ColorGradeSpec): string {
  const matrix = grade.rgb ? 'gbr' : grade.output.matrix;
  const range = grade.rgb ? 'full' : grade.output.range;
  return `zscale=primariesin=bt709:transferin=iec61966-2-1:matrixin=gbr:rangein=full:primaries=${grade.output.primaries}:transfer=${grade.output.transfer}:matrix=${matrix}:range=${range}:dither=error_diffusion`;
}

/** One-line description of the colour settings for tools and the CLI (`working acescg → output hdr10, float, MaxCLL 1000/400`). */
export function describeColor(color: ColorSettings): string {
  const parts = [`working ${color.workingSpace} → output ${color.output}`];
  if (color.float) parts.push('float');
  if (COLOR_OUTPUT_SPECS[color.output].hdr) parts.push(`MaxCLL ${color.hdr.maxCll}/${color.hdr.maxFall}`);
  return parts.join(', ');
}
