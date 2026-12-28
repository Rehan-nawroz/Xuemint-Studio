import { describe, expect, it } from 'vitest';
import { TRANSITIONS, parseProject } from '@xuemint/schema';
import {
  CATEGORY_ORDER,
  EFFECT_PRESETS,
  SPEED_RAMP_PRESETS,
  TRANSITION_PRESETS,
  VFX_PRESETS,
  applyBatch,
  presetKind,
  presetOps,
  speedRampKeys,
} from '../src/index.js';

function sampleProject() {
  return parseProject({
    schemaVersion: 3,
    id: 'prj_a17',
    name: 'A17 Catalogue',
    width: 1280,
    height: 720,
    fps: 30,
    background: '#000000',
    assets: [
      { id: 'ast_1', kind: 'video', path: 'a.mp4', duration: 4, width: 1280, height: 720, fps: 30, hasAudio: false },
    ],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [
          { id: 'clp_1', assetId: 'ast_1', start: 0, duration: 2 },
          { id: 'clp_2', assetId: 'ast_1', start: 2, duration: 2 },
        ],
      },
    ],
    fonts: [],
    luts: [],
    revision: 1,
    updatedAt: '2026-12-23T00:00:00.000Z',
  });
}

describe('A17 catalogues: VFX_PRESETS & TRANSITION_PRESETS', () => {
  it('preserves all 104 camera motion presets alongside 72 VFX and 53 transitions', () => {
    expect(EFFECT_PRESETS.length).toBe(104);
    expect(VFX_PRESETS.length).toBe(72);
    expect(TRANSITION_PRESETS.length).toBe(53);
    expect(new Set(VFX_PRESETS.map((p) => p.id)).size).toBe(72);
    expect(new Set(VFX_PRESETS.map((p) => p.name)).size).toBe(72);
    expect(new Set(TRANSITION_PRESETS.map((p) => p.id)).size).toBe(53);
    expect(new Set(TRANSITION_PRESETS.map((p) => p.kind))).toEqual(new Set(TRANSITIONS));
    expect(CATEGORY_ORDER.vfx).toEqual(['glitch', 'light', 'blur', 'stylize', 'distort', 'film']);
    expect(CATEGORY_ORDER.transitions).toEqual(['fades', 'slides', 'wipes', 'zoom', 'energy', 'matte']);
  });

  it('classifies the four speed-ramp presets and scales their bezier keys to the clip duration', () => {
    expect(SPEED_RAMP_PRESETS.map((preset) => preset.id)).toEqual(['ramp-fast-in', 'ramp-slow-mo', 'ramp-freeze', 'ramp-whip']);
    const project = sampleProject();
    expect(presetKind('ramp-slow-mo')).toBe('ramp');
    const ops = presetOps(project, { preset: 'ramp-slow-mo', clipId: 'clp_1' });
    expect(ops).toHaveLength(1);
    const args = ops[0]!.args as { clipId: string; keyframes: { speed: Array<{ at: number; value: number; bezier?: number[] }> } };
    expect(args.clipId).toBe('clp_1');
    expect(args.keyframes.speed).toEqual([
      { at: 0, value: 1, ease: 'linear' },
      { at: 0.7, value: 0.25, ease: 'linear', bezier: [0.42, 0, 0.58, 1] },
      { at: 1.3, value: 0.25, ease: 'linear' },
      { at: 2, value: 1, ease: 'linear', bezier: [0.42, 0, 0.58, 1] },
    ]);
    /* The ops apply cleanly: a bezier speed key is accepted by the schema. */
    const applied = applyBatch(project, { author: { kind: 'agent', name: 'test' }, ops });
    expect(applied.project.tracks[0]!.clips[0]!.keyframes.speed).toHaveLength(4);
    /* Without a clipId the ramp lands on every picture clip. */
    expect(presetOps(project, { preset: 'ramp-whip' }).map((op) => op.args.clipId)).toEqual(['clp_1', 'clp_2']);
    /* Keys are clamped to the clip duration and deduped for very short clips. */
    const short = speedRampKeys(SPEED_RAMP_PRESETS.find((preset) => preset.id === 'ramp-freeze')!, 0.1);
    expect(short.every((key) => key.at >= 0 && key.at <= 0.1)).toBe(true);
    expect(short[short.length - 1]!.at).toBe(0.1);
    expect(short.map((key) => key.at)).toEqual([...new Set(short.map((key) => key.at))]);
  });

  it('classifies and expands vfx-* and trans-* presets cleanly', () => {
    const project = sampleProject();
    expect(presetKind('vfx-rgb-split')).toBe('vfx');
    expect(presetKind('trans-wipe-left')).toBe('transition');

    const fxOps = presetOps(project, { preset: 'vfx-cyber-glitch', clipId: 'clp_1' });
    expect(fxOps).toEqual([
      {
        op: 'clip.update',
        args: {
          clipId: 'clp_1',
          effects: [
            { id: 'glitch-slices', strength: 1.1 },
            { id: 'rgb-split', strength: 0.9 },
          ],
        },
      },
    ]);

    const trOps = presetOps(project, { preset: 'trans-circle-open', clipId: 'clp_2' });
    expect(trOps).toEqual([
      {
        op: 'clip.update',
        args: {
          clipId: 'clp_2',
          transition: { kind: 'circle-open', duration: 0.55 },
        },
      },
    ]);
  });
});
