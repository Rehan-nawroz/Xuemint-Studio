import { describe, expect, it } from 'vitest';
import { PRESETS, compile, presetCanvas } from '../src/index.js';
import { makeProject } from './fixtures.js';

const wide = makeProject({ tracks: [] });
const square = makeProject({ tracks: [], width: 320, height: 320 });

describe('presets', () => {
  it('names four canvases', () => {
    expect(PRESETS).toEqual({
      '1080p': { width: 1920, height: 1080 },
      '720p': { width: 1280, height: 720 },
      'vertical-1080': { width: 1080, height: 1920 },
      'square-1080': { width: 1080, height: 1080 },
    });
  });

  it('keeps a matching aspect native and flags a different one', () => {
    expect(presetCanvas(wide, '1080p')).toEqual({ width: 1920, height: 1080, native: true });
    expect(presetCanvas(square, '1080p')).toEqual({ width: 1920, height: 1080, native: false });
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
