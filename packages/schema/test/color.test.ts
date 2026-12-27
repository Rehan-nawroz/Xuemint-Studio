import { describe, expect, it } from 'vitest';
import {
  COLOR_DEFAULTS,
  COLOR_OUTPUTS,
  COLOR_OUTPUT_SPECS,
  COLOR_SPACES,
  COLOR_SPACE_SPECS,
  ColorSettingsSchema,
  DEFAULT_MASTERING_DISPLAY,
  HDR_FORMATS,
  colorFloat,
  colorGradeSpec,
  colorHdrActive,
  colorInputFilter,
  colorOutputFilter,
  colorOutputSpec,
  colorOutputTags,
  colorProblem,
  colorWorkingBackFilter,
  colorSpaceSpec,
  describeColor,
  isNeutralColor,
  x265HdrParams,
} from '../src/color.js';

describe('managed colour schema', () => {
  it('lists the working spaces and delivery outputs with their zscale names', () => {
    expect(COLOR_SPACES).toEqual(['srgb', 'rec709', 'rec2020', 'p3', 'acescg']);
    expect(COLOR_OUTPUTS).toEqual(['srgb', 'rec709', 'rec2020', 'p3', 'hdr10', 'hlg']);
    expect(colorSpaceSpec('srgb')).toMatchObject({ primaries: 'bt709', transfer: 'iec61966-2-1' });
    expect(colorSpaceSpec('rec709')).toMatchObject({ primaries: 'bt709', transfer: 'bt709' });
    expect(colorSpaceSpec('rec2020')).toMatchObject({ primaries: 'bt2020', transfer: 'bt2020-10' });
    expect(colorSpaceSpec('p3')).toMatchObject({ primaries: 'smpte432', transfer: 'iec61966-2-1' });
    expect(colorSpaceSpec('acescg')).toMatchObject({ primaries: 'smpte428', transfer: 'linear' });
    expect(colorOutputSpec('hdr10')).toMatchObject({ primaries: 'bt2020', transfer: 'smpte2084', matrix: 'bt2020nc', range: 'limited', hdr: true });
    expect(colorOutputSpec('hlg')).toMatchObject({ primaries: 'bt2020', transfer: 'arib-std-b67', matrix: 'bt2020nc', range: 'limited', hdr: true });
    expect(colorOutputSpec('rec2020')).toMatchObject({ primaries: 'bt2020', transfer: 'bt2020-10', matrix: 'bt2020nc', hdr: false });
    expect(colorOutputSpec('p3')).toMatchObject({ primaries: 'smpte432', transfer: 'iec61966-2-1', matrix: 'bt709', hdr: false });
    for (const id of COLOR_SPACES) expect(COLOR_SPACE_SPECS[id].id).toBe(id);
    for (const id of COLOR_OUTPUTS) expect(COLOR_OUTPUT_SPECS[id].id).toBe(id);
  });

  it('defaults to the neutral sRGB working space, sRGB output, 8-bit processing and HDR10 metadata', () => {
    const color = ColorSettingsSchema.parse({});
    expect(color).toEqual(COLOR_DEFAULTS);
    expect(color).toMatchObject({ workingSpace: 'srgb', output: 'srgb', float: false });
    expect(color.hdr).toEqual({ maxCll: 1000, maxFall: 400, masteringDisplay: DEFAULT_MASTERING_DISPLAY });
    expect(isNeutralColor(color)).toBe(true);
    expect(colorFloat(color)).toBe(false);
    expect(colorHdrActive(color)).toBe(false);
    expect(colorGradeSpec(color, false)).toBeNull();
  });

  it('fills nested HDR defaults and refuses bad values', () => {
    const color = ColorSettingsSchema.parse({ workingSpace: 'acescg', output: 'hdr10', hdr: { maxCll: 4000 } });
    expect(color.hdr).toEqual({ maxCll: 4000, maxFall: 400, masteringDisplay: DEFAULT_MASTERING_DISPLAY });
    expect(ColorSettingsSchema.safeParse({ workingSpace: 'prophoto' }).success).toBe(false);
    expect(ColorSettingsSchema.safeParse({ output: 'dolby' }).success).toBe(false);
    expect(ColorSettingsSchema.safeParse({ float: 'yes' }).success).toBe(false);
    expect(ColorSettingsSchema.safeParse({ hdr: { maxCll: 20000 } }).success).toBe(false);
    expect(ColorSettingsSchema.safeParse({ hdr: { maxFall: -1 } }).success).toBe(false);
    expect(ColorSettingsSchema.safeParse({ hdr: { masteringDisplay: 'G(1,2)' } }).success).toBe(false);
    expect(ColorSettingsSchema.safeParse({ extra: 1 }).success).toBe(false);
  });

  it('treats float and HDR outputs as float processing and refuses HDR on 8-bit formats', () => {
    expect(colorFloat({ ...COLOR_DEFAULTS, float: true })).toBe(true);
    expect(colorFloat({ ...COLOR_DEFAULTS, output: 'hdr10' })).toBe(true);
    expect(colorFloat({ ...COLOR_DEFAULTS, output: 'hlg' })).toBe(true);
    expect(colorHdrActive({ ...COLOR_DEFAULTS, output: 'hlg' })).toBe(true);
    expect(isNeutralColor({ ...COLOR_DEFAULTS, float: true })).toBe(false);
    expect(isNeutralColor({ ...COLOR_DEFAULTS, workingSpace: 'acescg' })).toBe(false);
    expect(isNeutralColor({ ...COLOR_DEFAULTS, output: 'rec709' })).toBe(false);
    expect(HDR_FORMATS).toEqual(['h265', 'prores', 'prores4444', 'webm', 'png']);
    const hdr = { ...COLOR_DEFAULTS, output: 'hdr10' as const };
    expect(colorProblem(hdr)).toBeNull();
    for (const format of HDR_FORMATS) expect(colorProblem(hdr, format)).toBeNull();
    expect(colorProblem(hdr, 'h264')).toBe('Output hdr10 needs a 10-bit or 16-bit format (h265, prores, prores4444, webm, png); format h264 is 8-bit only.');
    expect(colorProblem(hdr, 'dnxhr')).toContain('format dnxhr is 8-bit only');
    expect(colorProblem({ ...COLOR_DEFAULTS, output: 'rec709' }, 'h264')).toBeNull();
    expect(colorProblem({ ...COLOR_DEFAULTS, float: true }, 'h264')).toBeNull();
  });

  it('builds the input and output zscale filters', () => {
    expect(colorInputFilter('srgb')).toBeNull();
    expect(colorInputFilter('acescg')).toBe(
      'zscale=primariesin=bt709:transferin=iec61966-2-1:matrixin=gbr:rangein=full:primaries=smpte428:transfer=linear:matrix=gbr:range=full',
    );
    expect(colorInputFilter('p3')).toContain('primaries=smpte432:transfer=iec61966-2-1');
    expect(colorWorkingBackFilter('srgb')).toBeNull();
    expect(colorWorkingBackFilter('acescg')).toBe(
      'zscale=primariesin=smpte428:transferin=linear:matrixin=gbr:rangein=full:primaries=bt709:transfer=iec61966-2-1:matrix=gbr:range=full',
    );
    const video = colorGradeSpec({ ...COLOR_DEFAULTS, workingSpace: 'acescg', output: 'hdr10' }, false)!;
    expect(video).toMatchObject({ float: true, rgb: false });
    expect(colorOutputFilter(video)).toBe(
      'zscale=primariesin=bt709:transferin=iec61966-2-1:matrixin=gbr:rangein=full:primaries=bt2020:transfer=smpte2084:matrix=bt2020nc:range=limited:dither=error_diffusion',
    );
    const png = colorGradeSpec({ ...COLOR_DEFAULTS, workingSpace: 'rec2020', output: 'rec2020' }, true)!;
    expect(png).toMatchObject({ float: false, rgb: true });
    expect(colorOutputFilter(png)).toBe(
      'zscale=primariesin=bt709:transferin=iec61966-2-1:matrixin=gbr:rangein=full:primaries=bt2020:transfer=bt2020-10:matrix=gbr:range=full:dither=error_diffusion',
    );
    expect(colorGradeSpec({ ...COLOR_DEFAULTS, float: true }, false)).toMatchObject({ float: true });
  });

  it('writes ffmpeg colour tags and libx265 HDR parameters', () => {
    expect(colorOutputTags({ ...COLOR_DEFAULTS, output: 'rec709' })).toEqual([
      '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv',
    ]);
    expect(colorOutputTags({ ...COLOR_DEFAULTS, output: 'hdr10' })).toEqual([
      '-color_primaries', 'bt2020', '-color_trc', 'smpte2084', '-colorspace', 'bt2020nc', '-color_range', 'tv',
    ]);
    expect(x265HdrParams({ ...COLOR_DEFAULTS, output: 'rec709' })).toBeNull();
    expect(x265HdrParams({ ...COLOR_DEFAULTS, output: 'hdr10' })).toBe(
      `hdr-opt=1:repeat-headers=1:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc:master-display=${DEFAULT_MASTERING_DISPLAY}:max-cll=1000,400`,
    );
    expect(x265HdrParams({ ...COLOR_DEFAULTS, output: 'hlg', hdr: { maxCll: 800, maxFall: 200, masteringDisplay: DEFAULT_MASTERING_DISPLAY } })).toContain(
      'transfer=arib-std-b67',
    );
    expect(x265HdrParams({ ...COLOR_DEFAULTS, output: 'hlg', hdr: { maxCll: 800, maxFall: 200, masteringDisplay: DEFAULT_MASTERING_DISPLAY } })).toContain('max-cll=800,200');
  });

  it('describes the colour settings in one line', () => {
    expect(describeColor(COLOR_DEFAULTS)).toBe('working srgb → output srgb');
    expect(describeColor({ ...COLOR_DEFAULTS, workingSpace: 'acescg', output: 'hdr10', float: true })).toBe(
      'working acescg → output hdr10, float, MaxCLL 1000/400',
    );
    expect(describeColor({ ...COLOR_DEFAULTS, output: 'rec709' })).toBe('working srgb → output rec709');
  });
});
