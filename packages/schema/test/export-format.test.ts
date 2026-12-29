import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EXR_COMPRESSION,
  DEFAULT_EXPORT_FORMAT,
  EXR_BIT_DEPTHS,
  EXR_COMPRESSIONS,
  EXPORT_FORMATS,
  EXPORT_RESIZE_QUALITIES,
  EXPORT_TEMPLATES,
  EXPORT_TEMPLATE_IDS,
  FIELD_ORDERS,
  MAX_OUTPUT_SIDE,
  MAX_RENDER_WORKERS,
  EXPORT_FORMAT_SPECS,
  PULLDOWN_CADENCES,
  alphaProblem,
  defaultOutForFormat,
  encodersForFormat,
  exrBitDepthProblem,
  exrCompressionProblem,
  exrOutputArgs,
  exportCodecArgs,
  exportCropProblem,
  exportFormatProblem,
  exportFormatSpec,
  exportOutputFps,
  exportOutputSize,
  exportPixFmt,
  exportResizeProblem,
  exportTemplateProblem,
  fieldOrderProblem,
  findExportTemplate,
  formatHasAlpha,
  formatNeedsEvenSides,
  isExportFormat,
  isPulldownCadence,
  pulldownActive,
  pulldownPattern,
  pulldownProblem,
  renderWorkersProblem,
  resolveAlpha,
  resolveExportFormat,
} from '../src/export-format.js';

describe('export format', () => {
  it('offers H.264, H.265, ProRes, ProRes 4444, DNxHR, WebM and PNG with H.264 as the default', () => {
    expect(EXPORT_FORMATS).toEqual(['h264', 'h265', 'av1', 'prores', 'prores4444', 'dnxhr', 'webm', 'hls', 'gif', 'png', 'exr', 'tiff', 'targa', 'jpeg']);
    expect(DEFAULT_EXPORT_FORMAT).toBe('h264');
    expect(resolveExportFormat(undefined)).toBe('h264');
    expect(resolveExportFormat('prores')).toBe('prores');
    expect(resolveExportFormat('prores4444')).toBe('prores4444');
    expect(resolveExportFormat('webm')).toBe('webm');
    for (const format of EXPORT_FORMATS) expect(isExportFormat(format)).toBe(true);
    expect(isExportFormat('mov')).toBe(false);
    expect(isExportFormat(undefined)).toBe(false);
  });

  it('is neutral when no format is asked for and names the allowed ones otherwise', () => {
    expect(exportFormatProblem(undefined)).toBeNull();
    for (const format of EXPORT_FORMATS) expect(exportFormatProblem(format)).toBeNull();
    expect(exportFormatProblem('vp8')).toBe('Format must be one of: h264, h265, av1, prores, prores4444, dnxhr, webm, hls, gif, png, exr, tiff, targa, jpeg.');
    expect(exportFormatProblem(1080)).toBe('Format must be one of: h264, h265, av1, prores, prores4444, dnxhr, webm, hls, gif, png, exr, tiff, targa, jpeg.');
  });

  it('gives each format its container, audio codec, pixel format and sequence flag', () => {
    const h264 = exportFormatSpec('h264');
    expect(h264).toMatchObject({ label: 'H.264', extension: '.mp4', sequence: false, audio: 'aac', muxer: 'mp4', pixFmt: 'yuv420p' });
    expect(exportFormatSpec('h265')).toMatchObject({ label: 'H.265', extension: '.mp4', sequence: false, audio: 'aac', muxer: 'mp4', pixFmt: 'yuv420p' });
    expect(exportFormatSpec('prores')).toMatchObject({ label: 'ProRes', extension: '.mov', sequence: false, audio: 'pcm_s16le', muxer: 'mov', pixFmt: 'yuv422p10le' });
    expect(exportFormatSpec('prores4444')).toMatchObject({ label: 'ProRes 4444', extension: '.mov', sequence: false, audio: 'pcm_s16le', muxer: 'mov', pixFmt: 'yuv444p10le' });
    expect(exportFormatSpec('dnxhr')).toMatchObject({ label: 'DNxHR', extension: '.mov', sequence: false, audio: 'pcm_s16le', muxer: 'mov', pixFmt: 'yuv422p' });
    expect(exportFormatSpec('webm')).toMatchObject({ label: 'WebM VP9', extension: '.webm', sequence: false, audio: 'opus', muxer: 'webm', pixFmt: 'yuv420p' });
    expect(exportFormatSpec('png')).toMatchObject({ label: 'PNG', extension: '', sequence: true, audio: 'none', muxer: 'image2', pixFmt: 'rgb24' });
    for (const format of EXPORT_FORMATS) expect(EXPORT_FORMAT_SPECS[format].id).toBe(format);
  });

  it('marks ProRes 4444, WebM VP9 and PNG as alpha-capable and picks their alpha pixel formats', () => {
    expect(EXPORT_FORMATS.filter((format) => formatHasAlpha(format))).toEqual(['prores4444', 'webm', 'png', 'exr', 'tiff', 'targa']);
    expect(formatHasAlpha('h264')).toBe(false);
    expect(formatHasAlpha('h265')).toBe(false);
    expect(formatHasAlpha('prores')).toBe(false);
    expect(formatHasAlpha('dnxhr')).toBe(false);
    expect(exportPixFmt('prores4444')).toBe('yuv444p10le');
    expect(exportPixFmt('prores4444', true)).toBe('yuva444p10le');
    expect(exportPixFmt('webm')).toBe('yuv420p');
    expect(exportPixFmt('webm', true)).toBe('yuva420p');
    expect(exportPixFmt('png')).toBe('rgb24');
    expect(exportPixFmt('png', true)).toBe('rgba');
    expect(exportPixFmt('h264', true)).toBe('yuv420p');
  });

  it('upgrades PNG to 16-bit and H.265/WebM to 10-bit when float processing is on', () => {
    expect(exportPixFmt('png', false, true)).toBe('rgb48be');
    expect(exportPixFmt('png', true, true)).toBe('rgba64be');
    expect(exportPixFmt('h265', false, true)).toBe('yuv420p10le');
    expect(exportPixFmt('webm', false, true)).toBe('yuv420p10le');
    expect(exportPixFmt('webm', true, true)).toBe('yuva420p');
    expect(exportPixFmt('h264', false, true)).toBe('yuv420p');
    expect(exportPixFmt('prores', false, true)).toBe('yuv422p10le');
    expect(exportPixFmt('prores4444', false, true)).toBe('yuv444p10le');
    expect(exportPixFmt('dnxhr', false, true)).toBe('yuv422p');
    expect(exportCodecArgs('prores4444', true)).toEqual(['-profile:v', '4']);
    expect(exportCodecArgs('prores4444', false)).toEqual([]);
    expect(exportCodecArgs('webm', true)).toEqual(['-auto-alt-ref', '0']);
    expect(exportCodecArgs('webm', false)).toEqual([]);
    expect(exportCodecArgs('png', true)).toEqual([]);
  });

  it('refuses alpha on formats without an alpha channel and resolves the default from the project', () => {
    expect(alphaProblem('h264', undefined)).toBeNull();
    expect(alphaProblem('h264', false)).toBeNull();
    expect(alphaProblem('h264', true)).toBe('Format h264 has no alpha channel; use prores4444, webm, png, exr, tiff, targa.');
    expect(alphaProblem('prores', true)).toBe('Format prores has no alpha channel; use prores4444, webm, png, exr, tiff, targa.');
    expect(alphaProblem('prores4444', true)).toBeNull();
    expect(alphaProblem('webm', true)).toBeNull();
    expect(alphaProblem('png', true)).toBeNull();
    expect(alphaProblem('webm', 'yes')).toBe('Alpha must be true or false.');
    expect(resolveAlpha('prores4444', undefined, true)).toBe(true);
    expect(resolveAlpha('prores4444', undefined, false)).toBe(false);
    expect(resolveAlpha('h264', undefined, true)).toBe(false);
    expect(resolveAlpha('prores4444', false, true)).toBe(false);
    expect(resolveAlpha('webm', true, false)).toBe(true);
  });

  it('lists encoder candidates per platform, falling back to the default list', () => {
    expect(encodersForFormat('h264', 'win32')).toEqual(['h264_nvenc', 'h264_qsv', 'h264_amf', 'h264_mf', 'libopenh264']);
    expect(encodersForFormat('h264', 'darwin')).toEqual(['h264_videotoolbox', 'libopenh264']);
    expect(encodersForFormat('h264', 'linux')).toEqual(['h264_nvenc', 'h264_qsv', 'libopenh264']);
    expect(encodersForFormat('h264', 'freebsd')).toEqual([]);
    expect(encodersForFormat('h265', 'win32')).toContain('libx265');
    expect(encodersForFormat('h265', 'darwin')[0]).toBe('hevc_videotoolbox');
    expect(encodersForFormat('h265', 'aix')).toEqual(['libx265']);
    expect(encodersForFormat('prores', 'win32')).toEqual(['prores_ks', 'prores_aw', 'prores']);
    expect(encodersForFormat('prores4444', 'win32')).toEqual(['prores_ks']);
    expect(encodersForFormat('dnxhr', 'linux')).toEqual(['dnxhd']);
    expect(encodersForFormat('webm', 'linux')).toEqual(['libvpx-vp9']);
    expect(encodersForFormat('png', 'win32')).toEqual(['png']);
  });

  it('validates render workers from 1 to MAX_RENDER_WORKERS', () => {
    expect(MAX_RENDER_WORKERS).toBe(8);
    expect(renderWorkersProblem(undefined)).toBeNull();
    expect(renderWorkersProblem(1)).toBeNull();
    expect(renderWorkersProblem(8)).toBeNull();
    expect(renderWorkersProblem(0)).toBe('Render workers must be a whole number from 1 to 8.');
    expect(renderWorkersProblem(9)).toBe('Render workers must be a whole number from 1 to 8.');
    expect(renderWorkersProblem(1.5)).toBe('Render workers must be a whole number from 1 to 8.');
    expect(renderWorkersProblem('4')).toBe('Render workers must be a whole number from 1 to 8.');
  });

  it('names default outputs: film<ext> for files, film-frames for PNG sequences', () => {
    expect(defaultOutForFormat('h264')).toBe('film.mp4');
    expect(defaultOutForFormat('h265')).toBe('film.mp4');
    expect(defaultOutForFormat('prores')).toBe('film.mov');
    expect(defaultOutForFormat('prores4444')).toBe('film.mov');
    expect(defaultOutForFormat('dnxhr')).toBe('film.mov');
    expect(defaultOutForFormat('webm')).toBe('film.webm');
    expect(defaultOutForFormat('png')).toBe('film-frames');
  });

  it('validates field orders and 3:2 pulldown cadences', () => {
    expect(FIELD_ORDERS).toEqual(['progressive', 'upper', 'lower']);
    expect(fieldOrderProblem(undefined)).toBeNull();
    for (const order of FIELD_ORDERS) expect(fieldOrderProblem(order)).toBeNull();
    expect(fieldOrderProblem('top')).toBe('Fields must be one of: progressive, upper, lower.');
    expect(PULLDOWN_CADENCES).toEqual(['off', 'wwssw', 'wssww']);
    expect(isPulldownCadence('wwssw')).toBe(true);
    expect(isPulldownCadence('swwws')).toBe(false);
    expect(pulldownPattern('wwssw')).toBe('23');
    expect(pulldownPattern('wssww')).toBe('32');
    expect(pulldownProblem(undefined, undefined)).toBeNull();
    expect(pulldownProblem('off', undefined)).toBeNull();
    expect(pulldownProblem('wwssw', 'upper')).toBeNull();
    expect(pulldownProblem('wssww', 'lower')).toBeNull();
    expect(pulldownProblem('wwssw', undefined)).toBe('3:2 pulldown needs field rendering: set fields to upper or lower.');
    expect(pulldownProblem('wwssw', 'progressive')).toBe('3:2 pulldown needs field rendering: set fields to upper or lower.');
    expect(pulldownProblem('swwws', 'upper')).toBe('Pulldown must be one of: off, wwssw, wssww.');
    expect(pulldownActive(undefined, 'upper')).toBe(false);
    expect(pulldownActive('off', 'upper')).toBe(false);
    expect(pulldownActive('wwssw', 'progressive')).toBe(false);
    expect(pulldownActive('wwssw', 'upper')).toBe(true);
    expect(pulldownActive('wssww', 'lower')).toBe(true);
    expect(exportOutputFps(24, 'wwssw', 'upper')).toBe(30);
    expect(exportOutputFps(24, 'off', 'upper')).toBe(24);
    expect(exportOutputFps(24, undefined, undefined)).toBe(24);
    expect(exportOutputFps(23.976, 'wwssw', 'lower')).toBeCloseTo(29.97, 2);
  });

  it('validates output crop and resize geometry', () => {
    const canvas = { width: 1280, height: 720 };
    expect(exportCropProblem(undefined, canvas)).toBeNull();
    expect(exportCropProblem({ x: 0, y: 0, width: 1280, height: 720 }, canvas)).toBeNull();
    expect(exportCropProblem({ x: 100, y: 50, width: 640, height: 360 }, canvas)).toBeNull();
    expect(exportCropProblem('full', canvas)).toBe('Crop must be { x, y, width, height } in whole pixels.');
    expect(exportCropProblem({ x: 0.5, y: 0, width: 10, height: 10 }, canvas)).toBe('Crop must be { x, y, width, height } in whole pixels.');
    expect(exportCropProblem({ x: -1, y: 0, width: 10, height: 10 }, canvas)).toBe('Crop x and y cannot be negative.');
    expect(exportCropProblem({ x: 0, y: 0, width: 0, height: 10 }, canvas)).toBe('Crop width and height must be at least 1 pixel.');
    expect(exportCropProblem({ x: 1200, y: 0, width: 100, height: 100 }, canvas)).toBe(
      'Crop goes past the 1280x720 canvas (x + width must be at most 1280, y + height at most 720).',
    );
    expect(exportResizeProblem(undefined, 'h264')).toBeNull();
    expect(exportResizeProblem({ width: 640, height: 360 }, 'h264')).toBeNull();
    expect(exportResizeProblem({ width: 640, height: 360, quality: 'low' }, 'png')).toBeNull();
    expect(exportResizeProblem({ width: 640 }, 'h264')).toBe('Resize must be { width, height } in whole pixels.');
    expect(exportResizeProblem({ width: 0, height: 360 }, 'h264')).toBe(`Resize width and height must be 1..${MAX_OUTPUT_SIDE} pixels.`);
    expect(exportResizeProblem({ width: 640, height: 360, quality: 'nearest' }, 'png')).toBe('Resize quality must be one of: low, high.');
    expect(exportResizeProblem({ width: 641, height: 360 }, 'h264')).toBe('Resize width and height must be even numbers for H.264 output.');
    expect(exportResizeProblem({ width: 641, height: 360 }, 'gif')).toBeNull();
    expect(exportResizeProblem({ width: 641, height: 360 }, 'jpeg')).toBeNull();
    expect(EXPORT_RESIZE_QUALITIES).toEqual(['low', 'high']);
    expect(formatNeedsEvenSides('h264')).toBe(true);
    expect(formatNeedsEvenSides('webm')).toBe(true);
    expect(formatNeedsEvenSides('png')).toBe(false);
    expect(exportOutputSize(canvas)).toEqual(canvas);
    expect(exportOutputSize(canvas, { x: 10, y: 10, width: 640, height: 360 })).toEqual({ width: 640, height: 360 });
    expect(exportOutputSize(canvas, { x: 10, y: 10, width: 640, height: 360 }, { width: 320, height: 180 })).toEqual({ width: 320, height: 180 });
  });

  it('describes OpenEXR compression, bit depth and arguments', () => {
    expect(EXR_COMPRESSIONS).toEqual(['none', 'rle', 'zip1', 'zip16']);
    expect(EXR_BIT_DEPTHS).toEqual(['half', 'float']);
    expect(DEFAULT_EXR_COMPRESSION).toBe('zip16');
    expect(exrCompressionProblem(undefined)).toBeNull();
    expect(exrCompressionProblem('zip16')).toBeNull();
    expect(exrCompressionProblem('piz')).toBe('EXR compression must be one of: none, rle, zip1, zip16.');
    expect(exrBitDepthProblem(undefined)).toBeNull();
    expect(exrBitDepthProblem('half')).toBeNull();
    expect(exrBitDepthProblem('32')).toBe('EXR bit depth must be one of: half, float.');
    expect(exrOutputArgs()).toEqual(['-compression', 'zip16']);
    expect(exrOutputArgs('none', 'float')).toEqual(['-compression', 'none']);
    expect(exrOutputArgs('zip1', 'half')).toEqual(['-compression', 'zip1', '-format', 'half']);
    expect(exrOutputArgs('rle')).toEqual(['-compression', 'rle']);
  });

  it('offers named output module templates', () => {
    expect(EXPORT_TEMPLATE_IDS).toHaveLength(EXPORT_TEMPLATES.length);
    expect(EXPORT_TEMPLATE_IDS[0]).toBe('web-h264');
    expect(findExportTemplate('web-h264')).toMatchObject({ format: 'h264' });
    expect(findExportTemplate('master-prores4444-alpha')).toMatchObject({ format: 'prores4444', alpha: true });
    expect(findExportTemplate('frames-exr-half')).toMatchObject({ format: 'exr', exrCompression: 'zip16', exrBitDepth: 'half' });
    expect(findExportTemplate('frames-png')).toMatchObject({ format: 'png' });
    expect(findExportTemplate('missing')).toBeUndefined();
    expect(exportTemplateProblem(undefined)).toBeNull();
    for (const id of EXPORT_TEMPLATE_IDS) expect(exportTemplateProblem(id)).toBeNull();
    expect(exportTemplateProblem('web-vp8')).toBe(`Export template must be one of: ${EXPORT_TEMPLATE_IDS.join(', ')}.`);
    for (const template of EXPORT_TEMPLATES) {
      expect(isExportFormat(template.format)).toBe(true);
      expect(formatHasAlpha(template.format) || template.alpha !== true).toBe(true);
      expect(exportFormatSpec(template.format).id).toBe(template.format);
    }
  });
});
