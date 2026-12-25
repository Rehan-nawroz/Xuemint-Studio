import { parseProject, TEXT_ANIMATIONS, type Project } from '@xuemint/schema';
import { describe, expect, it } from 'vitest';
import {
  ALL_TEXT_PRESETS,
  TEXT_FX_PRESETS,
  applyBatch,
  findText,
  presetKind,
  presetOps,
  type Author,
} from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };

function emptyDoc(): Project {
  return parseProject({
    schemaVersion: 3,
    id: 'prj_a19catalog',
    name: 'FX Catalog',
    width: 1920,
    height: 1080,
    fps: 30,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [],
    tracks: [],
  });
}

describe('A19 text effect catalogue', () => {
  it('expands every effect preset into valid operations that round-trip through parseProject', () => {
    for (const preset of TEXT_FX_PRESETS) {
      const doc = emptyDoc();
      expect(presetKind(preset.id), preset.id).toBe('text');
      expect(findText(preset.id)?.name, preset.id).toBe(preset.name);
      const ops = presetOps(doc, { preset: preset.id, at: 0.5 });
      expect(ops.length, preset.id).toBeGreaterThan(0);
      const applied = applyBatch(doc, { author: A, ops }).project;
      const clip = applied.tracks.flatMap((track) => track.clips).find((entry) => entry.text !== null);
      expect(clip, preset.id).toBeDefined();
      const text = clip!.text!;
      expect(TEXT_ANIMATIONS, preset.id).toContain(preset.style.animation);
      expect(text.animation, preset.id).toBe(preset.style.animation);
      expect(text.fontFamily, preset.id).toBe(preset.style.fontFamily);
      expect(text.color.toUpperCase(), preset.id).toBe(preset.style.color.toUpperCase());
      expect(() => parseProject(applied), preset.id).not.toThrow();
      expect(text.value, preset.id).toBe(preset.value ?? preset.name);
    }
  });

  it('round-trips every effect field through clip.setText', () => {
    const doc = emptyDoc();
    const preset = findText('text-fx-glow-rose')!;
    const applied = applyBatch(doc, { author: A, ops: presetOps(doc, { preset: preset.id }) }).project;
    const text = applied.tracks[0]!.clips[0]!.text!;
    expect(text.glow).toBe(8);
    expect(text.glowColor.toUpperCase()).toBe('#FF2D95');
    expect(text.glowStrength).toBe(0.95);

    const composite = applyBatch(doc, {
      author: A,
      ops: presetOps(doc, { preset: 'text-fx-outline-frame-double', at: 0 }),
    }).project;
    const frameText = composite.tracks[0]!.clips[0]!.text!;
    expect(frameText.frame).toBe('double');
    expect(frameText.frameWidth).toBe(6);
    expect(frameText.framePadding).toBe(24);

    for (const id of ['text-fx-extrude-classic', 'text-fx-chroma-split', 'text-fx-texture-grunge', 'text-fx-blend-multiply', 'text-fx-motion-out-spin', 'text-fx-mask-iris']) {
      const built = applyBatch(emptyDoc(), { author: A, ops: presetOps(emptyDoc(), { preset: id, at: 0 }) }).project;
      const builtText = built.tracks[0]!.clips[0]!.text!;
      expect(() => parseProject(built), id).not.toThrow();
      expect(builtText, id).toBeDefined();
    }
  });

  it('ships a searchable vocabulary for the new effects', () => {
    const haystack = TEXT_FX_PRESETS.map((preset) => `${preset.name} ${preset.tags!.join(' ')}`.toLowerCase());
    for (const word of ['glow', 'double', 'frame', 'shadow', '3d', 'rgb', 'grunge', 'mask', 'blend', 'easing', 'exit']) {
      expect(haystack.some((entry) => entry.includes(word)), word).toBe(true);
    }
    expect(ALL_TEXT_PRESETS.map((preset) => preset.id).filter((id) => id.startsWith('text-fx-'))).toHaveLength(108);
  });
});
