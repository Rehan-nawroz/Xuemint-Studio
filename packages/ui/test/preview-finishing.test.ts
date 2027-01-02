import { describe, expect, it } from 'vitest';
import { stageModel } from '../src/preview/model.js';
import { makeClip, makeProject, makeTrack } from './project-fixtures.js';

function withClip(patch: Parameters<typeof makeClip>[0]) {
  return makeProject({ tracks: [makeTrack({ clips: [makeClip(patch)] })] });
}

function pair(transition: { kind: 'dissolve' | 'fade' | 'slide'; duration: number }) {
  return makeProject({
    tracks: [
      makeTrack({
        clips: [
          makeClip({ id: 'clp_a', start: 0, duration: 2 }),
          makeClip({ id: 'clp_b', start: 2, duration: 2, transition }),
        ],
      }),
    ],
  });
}

describe('stage finishing', () => {
  it('draws the same grade as the renderer and tints the temperature', () => {
    const { layers } = stageModel(withClip({ brightness: 0.1, contrast: 0.2, saturation: -0.3, temperature: 0.4 }), 0.5, {
      width: 320,
      height: 180,
    });
    expect(layers[0]).toMatchObject({ filter: 'brightness(1.1) contrast(1.2) saturate(0.7)', tint: '#FF9A3C' });
    expect(layers[0]!.tintOpacity).toBeCloseTo(0.1);
    expect(stageModel(withClip({ temperature: -1 }), 0.5, { width: 320, height: 180 }).layers[0]).toMatchObject({
      tint: '#4AA3FF',
    });
  });

  it('puts invert in the CSS filter only when no canvas key is active', () => {
    const plain = stageModel(withClip({ invert: 0.5, brightness: 0.1 }), 0.5, { width: 320, height: 180 }).layers[0]!;
    expect(plain.filter).toBe('brightness(1.1) invert(0.5)');
    expect(plain).toMatchObject({ invert: 0.5, selective: null });

    const key = { target: '#0000ff', tolerance: 0.3, softness: 0.25, hue: -120, saturation: 0.2, amount: 1, region: null };
    const keyed = stageModel(withClip({ invert: 0.5, saturation: 0.2, selective: key }), 0.5, { width: 320, height: 180 }).layers[0]!;
    /* The canvas applies key then invert in one pass, so invert must not run twice. */
    expect(keyed.filter).toBe('saturate(1.2)');
    expect(keyed).toMatchObject({ invert: 0.5, selective: key });
  });

  it('leaves a neutral clip unfiltered and unchanged', () => {
    const layer = stageModel(withClip({}), 0.5, { width: 320, height: 180 }).layers[0]!;
    expect(layer.filter).toBeNull();
    expect(layer.tint).toBeNull();
    expect(layer.visual).toEqual({ left: 0, top: 0, width: 320, height: 180 });
  });

  it('fits the kept area into the layer box after an even crop', () => {
    const layer = stageModel(withClip({ crop: { left: 0.25, top: 0.25, right: 0.25, bottom: 0.25 } }), 0.5, {
      width: 320,
      height: 180,
    }).layers[0]!;
    expect(layer.visual.left).toBe(-160);
    expect(layer.visual.top).toBe(-90);
    expect(layer.visual.width).toBe(640);
    expect(layer.visual.height).toBe(360);
  });

  it('centres an uneven crop on the kept area', () => {
    const visual = stageModel(withClip({ crop: { left: 0.1, top: 0.2, right: 0.3, bottom: 0.1 } }), 0.5, {
      width: 320,
      height: 180,
    }).layers[0]!.visual;
    const scale = Math.min(1 / 0.6, 1 / 0.7);
    expect(visual.width).toBeCloseTo(320 * scale);
    expect(visual.height).toBeCloseTo(180 * scale);
    expect(visual.left).toBeCloseTo(160 - scale * 0.4 * 320);
    expect(visual.top).toBeCloseTo(90 - scale * 0.55 * 180);
  });

  it('keeps the whole letterboxed source rect when a crop matches the canvas aspect', () => {
    const project = makeProject({
      assets: [{ id: 'ast_v', kind: 'video', path: 'assets/ast_v.mp4', duration: 10, width: 90, height: 160, hasAudio: true }],
      tracks: [makeTrack({ clips: [makeClip({ crop: { left: 0.25, top: 0, right: 0.25, bottom: 0 } })] })],
    });
    const visual = stageModel(project, 0.5, { width: 320, height: 180 }).layers[0]!.visual;
    expect(visual.left).toBeCloseTo(109.375, 4);
    expect(visual.top).toBeCloseTo(0, 4);
    expect(visual.width).toBeCloseTo(101.25, 4);
    expect(visual.height).toBeCloseTo(180, 4);
  });

  it('carries frame bars to the stage and defaults them to neutral', () => {
    const bars = { top: 0.12, right: 0.05, bottom: 0.12, left: 0, color: '#ffffff' };
    expect(stageModel(withClip({ bars }), 0.5, { width: 320, height: 180 }).layers[0]!.bars).toEqual(bars);
    expect(stageModel(withClip({}), 0.5, { width: 320, height: 180 }).layers[0]!.bars).toEqual({
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      color: '#000000',
    });
  });

  it('carries above-text layering to the stage and defaults it to false', () => {
    expect(stageModel(withClip({ aboveText: true }), 0.5, { width: 320, height: 180 }).layers[0]!.aboveText).toBe(true);
    expect(stageModel(withClip({}), 0.5, { width: 320, height: 180 }).layers[0]!.aboveText).toBe(false);
  });

  it('carries both flips to the stage', () => {
    const layer = stageModel(withClip({ flipH: true, flipV: true }), 0.5, { width: 320, height: 180 }).layers[0]!;
    expect(layer).toMatchObject({ flipH: true, flipV: true });
  });

  it('holds the outgoing last frame under a dissolving incoming clip', () => {
    const { layers } = stageModel(pair({ kind: 'dissolve', duration: 1 }), 2.25, { width: 320, height: 180 });
    expect(layers.map((layer) => layer.clipId)).toEqual(['clp_a', 'clp_b']);
    expect(layers[0]).toMatchObject({ frozen: true, opacity: 1 });
    expect(layers[1]).toMatchObject({ frozen: false, opacity: 0.25, volume: 0.25 });
    expect(layers[1]!.transition).toEqual({ kind: 'dissolve', progress: 0.25, slide: 0 });
  });

  it('fades from the background without holding the outgoing frame', () => {
    const { layers } = stageModel(pair({ kind: 'fade', duration: 1 }), 2.25, { width: 320, height: 180 });
    expect(layers.map((layer) => layer.clipId)).toEqual(['clp_b']);
    expect(layers[0]).toMatchObject({ opacity: 0.25, volume: 0.25 });
  });

  it('slides the incoming clip while the held frame stays opaque', () => {
    const { layers } = stageModel(pair({ kind: 'slide', duration: 1 }), 2.25, { width: 320, height: 180 });
    expect(layers[0]).toMatchObject({ clipId: 'clp_a', frozen: true, opacity: 1 });
    expect(layers[1]).toMatchObject({ clipId: 'clp_b', opacity: 1 });
    expect(layers[1]!.transition).toEqual({ kind: 'slide', progress: 0.25, slide: 258 });
  });

  it('settles on the incoming clip once the transition has run', () => {
    const { layers } = stageModel(pair({ kind: 'dissolve', duration: 1 }), 3.5, { width: 320, height: 180 });
    expect(layers).toHaveLength(1);
    expect(layers[0]).toMatchObject({ clipId: 'clp_b', opacity: 1, transition: { progress: 1 } });
  });

  it('ignores a transition when the clips no longer touch', () => {
    const project = makeProject({
      tracks: [
        makeTrack({
          clips: [
            makeClip({ id: 'clp_a', start: 0, duration: 2 }),
            makeClip({ id: 'clp_b', start: 2.5, duration: 2, transition: { kind: 'dissolve', duration: 1 } }),
          ],
        }),
      ],
    });
    const { layers } = stageModel(project, 2.75, { width: 320, height: 180 });
    expect(layers.map((layer) => layer.clipId)).toEqual(['clp_b']);
    expect(layers[0]!.transition).toBeNull();
  });
});
