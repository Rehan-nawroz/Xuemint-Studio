import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EXPORT_FORMAT,
  EXPORT_FORMATS,
  EXPORT_FORMAT_SPECS,
  defaultOutForFormat,
  encodersForFormat,
  exportFormatProblem,
  exportFormatSpec,
  isExportFormat,
  resolveExportFormat,
} from '../src/export-format.js';

describe('export format', () => {
  it('offers H.264, H.265, ProRes, DNxHR and PNG with H.264 as the default', () => {
    expect(EXPORT_FORMATS).toEqual(['h264', 'h265', 'prores', 'dnxhr', 'png']);
    expect(DEFAULT_EXPORT_FORMAT).toBe('h264');
    expect(resolveExportFormat(undefined)).toBe('h264');
    expect(resolveExportFormat('prores')).toBe('prores');
    for (const format of EXPORT_FORMATS) expect(isExportFormat(format)).toBe(true);
    expect(isExportFormat('mov')).toBe(false);
    expect(isExportFormat(undefined)).toBe(false);
  });

  it('is neutral when no format is asked for and names the allowed ones otherwise', () => {
    expect(exportFormatProblem(undefined)).toBeNull();
    for (const format of EXPORT_FORMATS) expect(exportFormatProblem(format)).toBeNull();
    expect(exportFormatProblem('av1')).toBe('Format must be one of: h264, h265, prores, dnxhr, png.');
    expect(exportFormatProblem(1080)).toBe('Format must be one of: h264, h265, prores, dnxhr, png.');
  });

  it('gives each format its container, audio codec, pixel format and sequence flag', () => {
    const h264 = exportFormatSpec('h264');
    expect(h264).toMatchObject({ label: 'H.264', extension: '.mp4', sequence: false, audio: 'aac', muxer: 'mp4', pixFmt: 'yuv420p' });
    expect(exportFormatSpec('h265')).toMatchObject({ label: 'H.265', extension: '.mp4', sequence: false, audio: 'aac', muxer: 'mp4', pixFmt: 'yuv420p' });
    expect(exportFormatSpec('prores')).toMatchObject({ label: 'ProRes', extension: '.mov', sequence: false, audio: 'pcm_s16le', muxer: 'mov', pixFmt: 'yuv422p10le' });
    expect(exportFormatSpec('dnxhr')).toMatchObject({ label: 'DNxHR', extension: '.mov', sequence: false, audio: 'pcm_s16le', muxer: 'mov', pixFmt: 'yuv422p' });
    expect(exportFormatSpec('png')).toMatchObject({ label: 'PNG', extension: '', sequence: true, audio: 'none', muxer: 'image2', pixFmt: 'rgb24' });
    for (const format of EXPORT_FORMATS) expect(EXPORT_FORMAT_SPECS[format].id).toBe(format);
  });

  it('lists encoder candidates per platform, falling back to the default list', () => {
    expect(encodersForFormat('h264', 'win32')).toEqual(['h264_mf', 'libopenh264']);
    expect(encodersForFormat('h264', 'darwin')).toEqual(['h264_videotoolbox', 'libopenh264']);
    expect(encodersForFormat('h264', 'linux')).toEqual(['libopenh264']);
    expect(encodersForFormat('h264', 'freebsd')).toEqual([]);
    expect(encodersForFormat('h265', 'win32')).toContain('libx265');
    expect(encodersForFormat('h265', 'darwin')[0]).toBe('hevc_videotoolbox');
    expect(encodersForFormat('h265', 'aix')).toEqual(['libx265']);
    expect(encodersForFormat('prores', 'win32')).toEqual(['prores_ks', 'prores_aw', 'prores']);
    expect(encodersForFormat('dnxhr', 'linux')).toEqual(['dnxhd']);
    expect(encodersForFormat('png', 'win32')).toEqual(['png']);
  });

  it('names default outputs: film<ext> for files, film-frames for PNG sequences', () => {
    expect(defaultOutForFormat('h264')).toBe('film.mp4');
    expect(defaultOutForFormat('h265')).toBe('film.mp4');
    expect(defaultOutForFormat('prores')).toBe('film.mov');
    expect(defaultOutForFormat('dnxhr')).toBe('film.mov');
    expect(defaultOutForFormat('png')).toBe('film-frames');
  });
});
