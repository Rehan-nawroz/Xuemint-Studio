import { describe, expect, it } from 'vitest';
import {
  MAX_PLUGIN_VFX_PARAMS,
  PLUGIN_VFX_CATEGORIES,
  PLUGIN_VFX_KINDS,
  PluginVfxRefSchema,
  VfxContributionSchema,
  describePluginVfx,
  isNeutralPluginEffects,
  kernelSourceProblem,
  vfxGraphProblem,
  vfxKey,
  vfxParamDefaults,
  vfxParamsProblem,
} from '../src/vfx-plugin.js';

const ffmpegVfx = {
  id: 'glow',
  title: 'Glow',
  description: 'A soft screen glow.',
  category: 'optical',
  kind: 'ffmpeg',
  params: {
    sigma: { type: 'number', default: 6, minimum: 0.5, maximum: 40 },
    opacity: { type: 'number', default: 0.5, minimum: 0, maximum: 1 },
    mode: { type: 'string', default: 'screen', enum: ['screen', 'addition'] },
    tint: { type: 'boolean', default: false },
  },
  graph: '{in}format=gbrp,split[{tag}a][{tag}b];[{tag}b]gblur=sigma={sigma}[{tag}l];[{tag}a][{tag}l]blend=all_mode={mode}:all_opacity={opacity},format=rgba{out}',
};

const kernelVfx = {
  id: 'invert-red',
  title: 'Invert red',
  category: 'stylize',
  kind: 'kernel',
  params: { amount: { type: 'number', default: 1, minimum: 0, maximum: 1 } },
  source: 'const k = p.amount; return [255 - (255 - r) * k, g, b, a];',
};

describe('plugin VFX contributions', () => {
  it('lists the kinds and categories', () => {
    expect(PLUGIN_VFX_KINDS).toEqual(['ffmpeg', 'kernel']);
    expect(PLUGIN_VFX_CATEGORIES).toEqual(['optical', 'keying', 'particles', '3d', 'stylize', 'distort', 'other']);
  });

  it('accepts an ffmpeg fragment and a kernel contribution', () => {
    const ffmpeg = VfxContributionSchema.parse(ffmpegVfx);
    expect(ffmpeg).toMatchObject({ id: 'glow', kind: 'ffmpeg', category: 'optical' });
    expect(ffmpeg.description).toBe('A soft screen glow.');
    const kernel = VfxContributionSchema.parse(kernelVfx);
    expect(kernel).toMatchObject({ id: 'invert-red', kind: 'kernel', category: 'stylize', description: '' });
  });

  it('requires graph for ffmpeg and source for kernel, and refuses the other', () => {
    expect(VfxContributionSchema.safeParse({ ...ffmpegVfx, graph: undefined }).success).toBe(false);
    expect(VfxContributionSchema.safeParse({ ...ffmpegVfx, source: kernelVfx.source }).success).toBe(false);
    expect(VfxContributionSchema.safeParse({ ...kernelVfx, source: undefined }).success).toBe(false);
    expect(VfxContributionSchema.safeParse({ ...kernelVfx, graph: ffmpegVfx.graph }).success).toBe(false);
  });

  it('validates parameter specs and their defaults', () => {
    expect(VfxContributionSchema.safeParse({ ...ffmpegVfx, params: { a: { type: 'number', minimum: 5, maximum: 1 } } }).success).toBe(false);
    expect(VfxContributionSchema.safeParse({ ...ffmpegVfx, params: { a: { type: 'boolean', minimum: 0 } } }).success).toBe(false);
    expect(VfxContributionSchema.safeParse({ ...ffmpegVfx, params: { a: { type: 'number', enum: ['x'] } } }).success).toBe(false);
    expect(VfxContributionSchema.safeParse({ ...ffmpegVfx, params: { a: { type: 'integer', default: 1.5 } } }).success).toBe(false);
    expect(VfxContributionSchema.safeParse({ ...ffmpegVfx, params: { a: { type: 'number', default: 9, maximum: 2 } } }).success).toBe(false);
    expect(VfxContributionSchema.safeParse({ ...ffmpegVfx, params: { a: { type: 'string', default: 'z', enum: ['a', 'b'] } } }).success).toBe(false);
    expect(VfxContributionSchema.safeParse({ ...ffmpegVfx, params: { a: { type: 'boolean', default: 'yes' } } }).success).toBe(false);
    const many = Object.fromEntries(Array.from({ length: MAX_PLUGIN_VFX_PARAMS + 1 }, (_, i) => [`p${i}`, { type: 'number' }]));
    expect(VfxContributionSchema.safeParse({ ...ffmpegVfx, params: many }).success).toBe(false);
    expect(VfxContributionSchema.safeParse({ ...ffmpegVfx, params: { Bad: { type: 'number' } } }).success).toBe(false);
  });

  it('checks graph templates for placeholders and safe filtergraph characters', () => {
    expect(vfxGraphProblem(ffmpegVfx.graph, ['sigma', 'opacity', 'mode', 'tint'])).toBeNull();
    expect(vfxGraphProblem('{in}null{out}')).toBe('The graph template must contain at least one filter with options.');
    expect(vfxGraphProblem('format=gbrp{out}')).toBe('The graph template must use {in} exactly once.');
    expect(vfxGraphProblem('{in}format=gbrp')).toBe('The graph template must use {out} exactly once.');
    expect(vfxGraphProblem('{in}format=gbrp{out}{in}')).toBe('The graph template must use {in} exactly once.');
    expect(vfxGraphProblem('{in}format=gbrp,scale={size}{out}', [])).toContain('is not {in}, {out}, {tag}, {clipStart} or a declared parameter');
    expect(vfxGraphProblem('{in}format=gbrp,{unknown}{out}', [])).toContain('is not {in}, {out}, {tag}, {clipStart} or a declared parameter');
    expect(vfxGraphProblem('{in}format=gbrp,drawtext=text=x{out}', [])).toBeNull();
    expect(vfxGraphProblem('{in}format=gbrp;rm -rf $HOME{out}', [])).toContain('outside plain filtergraph syntax');
    expect(vfxGraphProblem('{in}format=gbrp\n{out}', [])).toBe('The graph template must be a single line.');
    expect(vfxGraphProblem('{in}format=gbrp{out}}', [])).toBe('The graph template has an unbalanced brace.');
    expect(vfxGraphProblem('', [])).toBe('An ffmpeg effect needs a graph template.');
    expect(vfxGraphProblem(42, [])).toBe('An ffmpeg effect needs a graph template string.');
  });

  it('checks kernel sources for host access and escapes', () => {
    expect(kernelSourceProblem(kernelVfx.source)).toBeNull();
    expect(kernelSourceProblem('return [r, g, b, a];')).toBeNull();
    expect(kernelSourceProblem('const k = p.amount; for (let i = 0; i < 2; i++) { } return [r * k, g, b, a];')).toBeNull();
    expect(kernelSourceProblem('return [process.env.X, g, b, a];')).toContain('may not use "process"');
    expect(kernelSourceProblem('return [require("fs"), g, b, a];')).toContain('may not use "require"');
    expect(kernelSourceProblem('return [this.x, g, b, a];')).toContain('may not use "this"');
    expect(kernelSourceProblem('return [({}).constructor.constructor("return process")(), g, b, a];')).toContain('may not use "constructor"');
    expect(kernelSourceProblem('return [\\u0072equire("fs"), g, b, a];')).toBe('The kernel source may not contain backslashes.');
    expect(kernelSourceProblem('const x = 1;')).toBe('The kernel source must return [r, g, b, a].');
    expect(kernelSourceProblem('')).toBe('A kernel effect needs a source body.');
    expect(kernelSourceProblem(7)).toBe('A kernel effect needs a source string.');
  });

  it('fills parameter defaults and validates values', () => {
    const contribution = VfxContributionSchema.parse(ffmpegVfx);
    expect(vfxParamDefaults(contribution)).toEqual({ sigma: 6, opacity: 0.5, mode: 'screen', tint: false });
    const bare = VfxContributionSchema.parse({
      ...kernelVfx,
      params: { n: { type: 'number', minimum: 2 }, i: { type: 'integer' }, b: { type: 'boolean' }, s: { type: 'string', enum: ['a', 'b'] } },
    });
    expect(vfxParamDefaults(bare)).toEqual({ n: 2, i: 0, b: false, s: 'a' });
    expect(vfxParamsProblem(contribution, { sigma: 8, opacity: 0.25, mode: 'addition', tint: true })).toBeNull();
    expect(vfxParamsProblem(contribution, { sigma: 0.1 })).toBe('Parameter "sigma" must be at least 0.5.');
    expect(vfxParamsProblem(contribution, { sigma: 99 })).toBe('Parameter "sigma" must be at most 40.');
    expect(vfxParamsProblem(contribution, { sigma: 'big' })).toBe('Parameter "sigma" must be a number.');
    expect(vfxParamsProblem(contribution, { mode: 'multiply' })).toBe('Parameter "mode" must be one of screen, addition.');
    expect(vfxParamsProblem(contribution, { tint: 1 })).toBe('Parameter "tint" must be true or false.');
    expect(vfxParamsProblem(contribution, { nope: 1 })).toBe('Unknown parameter "nope" for glow.');
    expect(vfxParamsProblem(bare, { i: 1.5 })).toBe('Parameter "i" must be a whole number.');
    expect(vfxParamsProblem(bare, { s: 3 })).toBe('Parameter "s" must be a string.');
  });

  it('keys and describes plugin effect references', () => {
    expect(vfxKey('acme.fx', 'glow')).toBe('acme.fx/glow');
    const ref = PluginVfxRefSchema.parse({ plugin: 'acme.fx', effect: 'glow', params: { sigma: 8 } });
    expect(ref).toEqual({ plugin: 'acme.fx', effect: 'glow', strength: 1, params: { sigma: 8 } });
    expect(describePluginVfx(ref)).toBe('acme.fx/glow sigma=8');
    expect(describePluginVfx({ plugin: 'acme.fx', effect: 'glow', strength: 0.5, params: { mode: 'screen', tint: true } })).toBe('acme.fx/glow x0.5 mode=screen tint=true');
    expect(isNeutralPluginEffects([])).toBe(true);
    expect(isNeutralPluginEffects([{ plugin: 'acme.fx', effect: 'glow', strength: 0, params: {} }])).toBe(true);
    expect(isNeutralPluginEffects([ref])).toBe(false);
    expect(PluginVfxRefSchema.safeParse({ plugin: 'Acme', effect: 'glow' }).success).toBe(false);
    expect(PluginVfxRefSchema.safeParse({ plugin: 'acme.fx', effect: 'glow', strength: 3 }).success).toBe(false);
    expect(PluginVfxRefSchema.safeParse({ plugin: 'acme.fx', effect: 'glow', params: { a: [1] } }).success).toBe(false);
  });
});
