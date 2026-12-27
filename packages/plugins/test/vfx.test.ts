import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { XuemintError } from '@xuemint/schema';
import { PluginHost, parsePluginManifest, vfxRegistry } from '../src/index.js';

const glow = {
  id: 'glow',
  title: 'Glow',
  description: 'A soft screen glow.',
  category: 'optical',
  kind: 'ffmpeg',
  params: {
    sigma: { type: 'number', default: 6, minimum: 0.5, maximum: 40 },
    opacity: { type: 'number', default: 0.5, minimum: 0, maximum: 1 },
  },
  graph: '{in}format=gbrp,split[{tag}a][{tag}b];[{tag}b]gblur=sigma={sigma}[{tag}l];[{tag}a][{tag}l]blend=all_mode=screen:all_opacity={opacity},format=rgba{out}',
};

const invertRed = {
  id: 'invert-red',
  title: 'Invert red',
  category: 'stylize',
  kind: 'kernel',
  params: { amount: { type: 'number', default: 1, minimum: 0, maximum: 1 } },
  source: 'const k = p.amount; return [255 - (255 - r) * k, g, b, a];',
};

const manifest = {
  schemaVersion: 1,
  id: 'acme.fx',
  name: 'Acme FX',
  version: '1.0.0',
  description: 'Third-party effects used by the VFX host tests.',
  main: 'index.mjs',
  vfx: [glow, invertRed],
};

function failure(value: unknown): XuemintError {
  try {
    parsePluginManifest(value);
  } catch (error) {
    if (error instanceof XuemintError) return error;
    throw error;
  }
  throw new Error('The manifest was accepted.');
}

async function writePlugin(directory: string, value: unknown = manifest): Promise<void> {
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, 'plugin.json'), JSON.stringify(value, null, 2));
  await writeFile(join(directory, 'index.mjs'), 'export function activate() { return {}; }\n');
}

let root: string;
let sourceDir: string;
let host: PluginHost;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint vfx plugins '));
  sourceDir = await mkdtemp(join(tmpdir(), 'xuemint vfx source '));
  host = new PluginHost({ root });
  await writePlugin(sourceDir);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
  await rm(sourceDir, { recursive: true, force: true });
});

describe('plugin vfx contributions', () => {
  it('accepts a vfx-only plugin with no actions', () => {
    const parsed = parsePluginManifest(manifest);
    expect(parsed.actions).toEqual([]);
    expect(parsed.vfx.map((contribution) => contribution.id)).toEqual(['glow', 'invert-red']);
    expect(parsed.vfx[0]).toMatchObject({ kind: 'ffmpeg', category: 'optical', description: 'A soft screen glow.' });
    expect(parsed.vfx[1]).toMatchObject({ kind: 'kernel', category: 'stylize', description: '' });
  });

  it('requires at least one action or vfx effect', () => {
    const error = failure({ ...manifest, vfx: [] });
    expect(error.code).toBe('PLUGIN_INVALID');
    expect(error.message).toContain('at least one action or one vfx effect');
  });

  it('refuses duplicate vfx ids and invalid contributions', () => {
    expect(failure({ ...manifest, vfx: [glow, glow] }).message).toContain('is used twice');
    expect(failure({ ...manifest, vfx: [{ ...glow, graph: '{in}null{out}' }] }).message).toContain('at least one filter with options');
    expect(failure({ ...manifest, vfx: [{ ...glow, graph: '{in}format=gbrp,scale={size}{out}' }] }).message).toContain('not {in}, {out}, {tag}, {clipStart} or a declared parameter');
    expect(failure({ ...manifest, vfx: [{ ...invertRed, source: 'return [process.env.X, g, b, a];' }] }).message).toContain('may not use "process"');
    expect(failure({ ...manifest, vfx: [{ ...invertRed, source: 'const x = 1;' }] }).message).toContain('must return [r, g, b, a]');
    expect(failure({ ...manifest, vfx: [{ ...glow, params: { sigma: { type: 'number', default: 99, maximum: 40 } } }] }).message).toContain('above its maximum');
  });

  it('lists vfx contributions only when the plugin is enabled and ready', async () => {
    await host.install(sourceDir);
    expect(await host.vfx()).toEqual([]);
    const [disabled] = await host.list();
    expect(disabled?.vfx.map((contribution) => contribution.id)).toEqual(['glow', 'invert-red']);
    expect(disabled?.vfx.every((contribution) => !contribution.available)).toBe(true);
    await host.update('acme.fx', { enabled: true });
    const available = await host.vfx();
    expect(available.map((contribution) => `${contribution.pluginId}/${contribution.id}`)).toEqual(['acme.fx/glow', 'acme.fx/invert-red']);
    expect(available[0]).toMatchObject({ pluginName: 'Acme FX', pluginVersion: '1.0.0', available: true, kind: 'ffmpeg' });
    const registry = vfxRegistry(available);
    expect(Object.keys(registry).sort()).toEqual(['acme.fx/glow', 'acme.fx/invert-red']);
    expect(registry['acme.fx/glow']).toEqual({
      id: 'glow',
      title: 'Glow',
      description: 'A soft screen glow.',
      category: 'optical',
      kind: 'ffmpeg',
      params: glow.params,
      graph: glow.graph,
    });
    expect(registry['acme.fx/invert-red']).toEqual({
      id: 'invert-red',
      title: 'Invert red',
      description: '',
      category: 'stylize',
      kind: 'kernel',
      params: invertRed.params,
      source: invertRed.source,
    });
  });

  it('hides vfx contributions until the plugin is enabled with its permissions granted', async () => {
    await writePlugin(sourceDir, { ...manifest, permissions: ['network'] });
    await host.install(sourceDir);
    expect(await host.vfx()).toEqual([]);
    await host.update('acme.fx', { enabled: true, granted: ['network'] });
    expect((await host.vfx()).map((contribution) => contribution.id)).toEqual(['glow', 'invert-red']);
  });
});
