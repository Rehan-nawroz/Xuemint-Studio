import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EXPORT_FORMAT,
  EXPORT_FORMATS,
  MAX_RENDER_WORKERS,
  EXPORT_FORMAT_SPECS,
  alphaProblem,
  defaultOutForFormat,
  encodersForFormat,
  exportCodecArgs,
  exportFormatProblem,
  exportFormatSpec,
  exportPixFmt,
  renderWorkersProblem,
  formatHasAlpha,
  isExportFormat,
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
});
