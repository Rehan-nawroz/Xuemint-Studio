import { describe, expect, it } from 'vitest';
import {
  EFFECTCRAFT_BLEND_MODES,
  EFFECTCRAFT_CATEGORIES,
  EFFECTCRAFT_EFFECTS,
  EFFECTCRAFT_LAYER_STYLES,
  EFFECTCRAFT_ROADMAP,
  VFX_CATEGORIES,
  VFX_IDS,
  VFX_REGISTRY,
  VFX_STRENGTH_PARAM,
  effectcraftCoverage,
  effectcraftEffect,
  effectcraftRoadmap,
  missingEffectCraftEffects,
  vfxCategory,
  vfxLabel,
  vfxSpec,
  vfxSpecsInCategory,
} from '../src/index.js';

describe('VFX registry metadata (rank 5)', () => {
  it('describes every built-in VFX id with a name, category, description, tags and strength note', () => {
    expect(VFX_REGISTRY).toHaveLength(VFX_IDS.length);
    expect(VFX_REGISTRY).toHaveLength(62);
    expect(new Set(VFX_REGISTRY.map((spec) => spec.id))).toEqual(new Set(VFX_IDS));
    for (const spec of VFX_REGISTRY) {
      expect(spec.category).toBe(vfxCategory(spec.id));
      expect(spec.name.length).toBeGreaterThan(2);
      expect(spec.description.length).toBeGreaterThan(10);
      expect(spec.tags.length).toBeGreaterThan(0);
      expect(spec.strength.length).toBeGreaterThan(5);
      expect(spec.params).toEqual([VFX_STRENGTH_PARAM]);
      expect(vfxSpec(spec.id)).toBe(spec);
      expect(vfxLabel(spec.id)).toBe(spec.name);
    }
    expect(VFX_CATEGORIES.map((entry) => entry.id)).toEqual([...new Set(VFX_REGISTRY.map((spec) => spec.category))]);
    expect(VFX_CATEGORIES).toHaveLength(10);
    for (const entry of VFX_CATEGORIES) {
      expect(entry.label.length).toBeGreaterThan(2);
      expect(entry.description.length).toBeGreaterThan(5);
    }
    expect(vfxSpecsInCategory('layer').map((spec) => spec.id)).toEqual([
      'layer-drop-shadow',
      'layer-inner-glow',
      'layer-outer-glow',
      'layer-bevel',
      'layer-satin',
      'layer-stroke',
    ]);
    expect(VFX_STRENGTH_PARAM).toMatchObject({ id: 'strength', type: 'number', default: 1, minimum: 0, maximum: 2 });
  });

  it('maps built-in effects to the EffectCraft registry entries they cover', () => {
    const mapped = VFX_REGISTRY.flatMap((spec) => spec.effectcraft.map((id) => ({ id, vfx: spec.id })));
    expect(mapped.length).toBeGreaterThan(20);
    for (const { id, vfx } of mapped) {
      const effect = effectcraftEffect(id);
      expect(effect, id).toBeDefined();
      expect(effect!.xuemint).toContain(vfx);
    }
    expect(vfxSpec('layer-drop-shadow').effectcraft).toEqual(['ec.perspective.dropshadow']);
    expect(vfxSpec('layer-drop-shadow').effectcraftStyle).toBe('dropShadow');
    expect(vfxSpec('layer-inner-glow').effectcraftStyle).toBe('innerGlow');
    expect(vfxSpec('keylight').effectcraft).toEqual(['ec.keying.keylight']);
    expect(vfxSpec('posterize-time').effectcraft).toEqual(['ec.time.posterizetime']);
    expect(vfxSpec('wave-world').effectcraft).toEqual(['ec.sim.waveworld']);
  });

  it('carries the full EffectCraft catalogue: 308 effects, 21 categories, layer styles and blend modes', () => {
    expect(EFFECTCRAFT_EFFECTS).toHaveLength(308);
    expect(EFFECTCRAFT_CATEGORIES).toHaveLength(21);
    expect(new Set(EFFECTCRAFT_EFFECTS.map((effect) => effect.category))).toEqual(new Set(EFFECTCRAFT_CATEGORIES));
    expect(new Set(EFFECTCRAFT_EFFECTS.map((effect) => effect.id)).size).toBe(308);
    expect(EFFECTCRAFT_EFFECTS.filter((effect) => effect.partial === true).map((effect) => effect.id)).toEqual([
      'ec.sim.ccparticleworld',
    ]);
    expect(EFFECTCRAFT_EFFECTS.find((effect) => effect.id === 'ec.blur.gaussian')).toMatchObject({
      name: 'Gaussian Blur',
      category: 'Blur & Sharpen',
      params: 3,
      gpu: true,
      float: true,
      xuemint: ['soft-focus'],
    });
    expect(EFFECTCRAFT_LAYER_STYLES).toHaveLength(9);
    expect(EFFECTCRAFT_LAYER_STYLES.filter((style) => style.xuemint !== null)).toHaveLength(6);
    expect(EFFECTCRAFT_LAYER_STYLES.map((style) => style.id)).toEqual([
      'dropShadow',
      'innerShadow',
      'outerGlow',
      'innerGlow',
      'bevelEmboss',
      'satin',
      'colorOverlay',
      'gradientOverlay',
      'stroke',
    ]);
    expect(EFFECTCRAFT_BLEND_MODES).toHaveLength(38);
    expect(EFFECTCRAFT_BLEND_MODES[0]).toBe('Normal');
    expect(EFFECTCRAFT_BLEND_MODES.at(-1)).toBe('Luminescent Premul');
  });

  it('computes coverage and keeps the roadmap on real, missing EffectCraft effects', () => {
    const coverage = effectcraftCoverage();
    expect(coverage.total).toBe(308);
    expect(coverage.partial).toBe(1);
    expect(coverage.covered).toBe(EFFECTCRAFT_EFFECTS.filter((effect) => effect.xuemint.length > 0).length);
    expect(coverage.covered).toBe(52);
    expect(coverage.missing).toBe(256);
    expect(coverage.categories).toHaveLength(21);
    expect(coverage.categories.reduce((sum, entry) => sum + entry.total, 0)).toBe(308);
    expect(coverage.categories.reduce((sum, entry) => sum + entry.covered, 0)).toBe(coverage.covered);
    expect(coverage.categories.find((entry) => entry.category === 'Audio')).toMatchObject({ total: 13, covered: 5 });
    expect(coverage.categories.find((entry) => entry.category === 'Immersive Video')).toMatchObject({ total: 12, covered: 0 });
    const missing = missingEffectCraftEffects();
    expect(missing).toHaveLength(coverage.missing);
    expect(missing.every((effect) => effect.xuemint.length === 0)).toBe(true);
    expect(EFFECTCRAFT_ROADMAP).toHaveLength(52);
    const ids = new Set(EFFECTCRAFT_EFFECTS.map((effect) => effect.id));
    for (const item of EFFECTCRAFT_ROADMAP) {
      expect(ids.has(item.id), item.id).toBe(true);
      const effect = effectcraftEffect(item.id)!;
      expect(effect.xuemint).toEqual([]);
      expect(item.name).toBe(effect.name);
      expect(item.category).toBe(effect.category);
      expect(item.params).toBe(effect.params);
      expect(item.gap.length).toBeGreaterThan(10);
      expect(item.tier === 1 || item.tier === 2).toBe(true);
    }
    expect(effectcraftRoadmap(1)).toHaveLength(14);
    expect(effectcraftRoadmap(2)).toHaveLength(38);
    expect(effectcraftRoadmap()).toHaveLength(EFFECTCRAFT_ROADMAP.length);
    expect(effectcraftRoadmap(1).map((item) => item.id)).toContain('ec.blur.directional');
    expect(effectcraftRoadmap(1).map((item) => item.id)).toContain('ec.audio.delay');
    expect(effectcraftRoadmap(1).map((item) => item.id)).toContain('ec.audio.stereomixer');
    const mappedFeatures = EFFECTCRAFT_EFFECTS.flatMap((effect) => effect.xuemint);
    const known = new Set<string>(VFX_IDS);
    for (const feature of mappedFeatures) {
      const ok = known.has(feature) || /^(grade|clip|keyframes|audio|shape|transition|look)(\.|$)/.test(feature);
      expect(ok, feature).toBe(true);
    }
  });
});
