import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EFFECTCRAFT_ROADMAP, effectcraftCoverage } from '@xuemint/schema';
import { run } from '../src/run.js';

type Lines = { out: string[]; err: string[] };

let root: string;
let dir: string;

async function cli(argv: string[]): Promise<{ code: number; out: string[]; err: string[] }> {
  const lines: Lines = { out: [], err: [] };
  const code = await run(argv, { out: (line) => lines.out.push(line), err: (line) => lines.err.push(line), cwd: root, env: {} });
  return { code, ...lines };
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint-cli-vfx-'));
  dir = join(root, 'film');
  expect((await cli(['new', dir, '--size', '320x180', '--fps', '10'])).code).toBe(0);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('vfx registry CLI (rank 5)', () => {
  it('lists the built-in VFX registry and filters by category', async () => {
    const all = await cli(['vfx', dir, 'registry']);
    expect(all.code).toBe(0);
    const text = all.out.join('\n');
    expect(text).toContain('rgb-split  glitch  RGB Split  —');
    expect(text).toContain('layer-drop-shadow  layer  Drop Shadow  —');
    expect(text).toContain('(Channel offset: 6 px per unit.)');
    expect(text).toContain('Built-in VFX: 62 effect(s) in 10 categories; EffectCraft coverage: 52/308 effects covered, 256 missing.');
    const layer = await cli(['vfx', dir, 'registry', '--category', 'layer']);
    expect(layer.code).toBe(0);
    const layerText = layer.out.join('\n');
    expect(layerText).toContain('layer-satin  layer  Satin');
    expect(layerText).not.toContain('rgb-split');
    expect(layerText).toContain('Built-in VFX: 6 effect(s) in layer;');
    const bad = await cli(['vfx', dir, 'registry', '--category', 'nope']);
    expect(bad.code).toBe(2);
    expect(bad.err.join('\n')).toContain('--category must be one of glitch, light, blur, stylize, distort, film, layer, time, key, sim');
  });

  it('lists the missing-effect roadmap and returns JSON registry data', async () => {
    const coverage = effectcraftCoverage();
    const missing = await cli(['vfx', dir, 'registry', '--missing']);
    expect(missing.code).toBe(0);
    const text = missing.out.join('\n');
    expect(text).toContain('tier 1  ec.blur.directional  Blur & Sharpen  Directional Blur  — Only fixed 0/45/90 degree motion blur');
    expect(text).toContain('tier 1  ec.audio.delay  Audio  Delay  — No standalone audio delay effect');
    expect(text).toContain(`EffectCraft coverage: ${coverage.covered}/${coverage.total} effects covered, ${coverage.missing} missing (${EFFECTCRAFT_ROADMAP.length} roadmap items listed).`);

    const json = await cli(['vfx', dir, 'registry', '--json']);
    expect(json.code).toBe(0);
    const payload = JSON.parse(json.out.at(-1)!) as {
      effects: Array<{ id: string; name: string }>;
      categories: Array<{ id: string }>;
      coverage: { total: number; covered: number; missing: number; partial: number };
      roadmap: unknown[];
      layerStyles: unknown[];
      blendModes: string[];
      missing?: unknown[];
    };
    expect(payload.effects).toHaveLength(62);
    expect(payload.effects.find((spec) => spec.id === 'layer-drop-shadow')?.name).toBe('Drop Shadow');
    expect(payload.categories).toHaveLength(10);
    expect(payload.coverage).toMatchObject({ total: 308, covered: 52, missing: 256, partial: 1 });
    expect(payload.roadmap).toHaveLength(EFFECTCRAFT_ROADMAP.length);
    expect(payload.layerStyles).toHaveLength(9);
    expect(payload.blendModes).toHaveLength(38);
    expect(payload.missing).toBeUndefined();

    const withMissing = await cli(['vfx', dir, 'registry', '--missing', '--json']);
    expect(withMissing.code).toBe(0);
    expect((JSON.parse(withMissing.out.at(-1)!) as { missing: unknown[] }).missing).toHaveLength(256);

    const filtered = await cli(['vfx', dir, 'registry', '--category', 'time', '--json']);
    expect(filtered.code).toBe(0);
    expect((JSON.parse(filtered.out.at(-1)!) as { effects: Array<{ id: string }> }).effects.map((spec) => spec.id)).toEqual([
      'echo',
      'posterize-time',
      'time-displacement',
    ]);
  });
});
