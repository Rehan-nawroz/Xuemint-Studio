import { describe, expect, it } from 'vitest';
import { PRESETS, compile, presetCanvas } from '../src/index.js';
import { makeProject } from './fixtures.js';

const wide = makeProject({ tracks: [] });
const square = makeProject({ tracks: [], width: 320, height: 320 });
const portrait = makeProject({ tracks: [], width: 1440, height: 1600 });

describe('presets', () => {
  it('names eight canvases including 4K presets', () => {
    expect(PRESETS).toEqual({
      '1080p': { width: 1920, height: 1080 },
      '720p': { width: 1280, height: 720 },
      'vertical-1080': { width: 1080, height: 1920 },
      'square-1080': { width: 1080, height: 1080 },
      'portrait-1440': { width: 1440, height: 1600 },
      'landscape-4k': { width: 3840, height: 2160 },
      'portrait-4k': { width: 2160, height: 3840 },
      'square-4k': { width: 2160, height: 2160 },
    });
  });

  it('keeps a matching aspect native and flags a different one', () => {
    expect(presetCanvas(wide, '1080p')).toEqual({ width: 1920, height: 1080, native: true });
    expect(presetCanvas(square, '1080p')).toEqual({ width: 1920, height: 1080, native: false });
    expect(presetCanvas(portrait, 'portrait-1440')).toEqual({ width: 1440, height: 1600, native: true });
    expect(presetCanvas(wide, 'portrait-1440')).toEqual({ width: 1440, height: 1600, native: false });
  });

  it('draws a 9:10 project natively at 1440x1600 and pads a wide one', () => {
    const native = compile(portrait, { projectDir: 'C:/p', ...PRESETS['portrait-1440'] });
    expect(native.inputs.join(' ')).toContain('color=c=0x0F1F1B:s=1440x1600');
    expect(native.filterComplex).not.toContain('scale=1440:1600:force_original_aspect_ratio=decrease');
    expect(native).toMatchObject({ width: 1440, height: 1600 });

    const padded = compile(wide, { projectDir: 'C:/p', ...PRESETS['portrait-1440'] });
    expect(padded.filterComplex).toContain('scale=1440:1600:force_original_aspect_ratio=decrease');
    expect(padded.filterComplex).toContain('pad=1440:1600:(ow-iw)/2:(oh-ih)/2');
    expect(padded).toMatchObject({ width: 1440, height: 1600 });
  });

  it('draws at the preset size when the aspect matches', () => {
    const graph = compile(wide, { projectDir: 'C:/p', ...PRESETS['1080p'] });
    expect(graph.inputs.join(' ')).toContain('color=c=0x0F1F1B:s=1920x1080');
    expect(graph.filterComplex).not.toContain('scale=1920:1080:force_original_aspect_ratio=decrease');
    expect(graph).toMatchObject({ width: 1920, height: 1080 });
  });

  it('renders at project size and pads into a different aspect', () => {
    const graph = compile(square, { projectDir: 'C:/p', ...PRESETS['1080p'] });
    expect(graph.filterComplex).toContain('scale=1920:1080:force_original_aspect_ratio=decrease');
    expect(graph.filterComplex).toContain('pad=1920:1080:(ow-iw)/2:(oh-ih)/2');
    expect(graph).toMatchObject({ width: 1920, height: 1080 });
  });
});
