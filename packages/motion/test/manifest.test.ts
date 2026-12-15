import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ManifestSchema,
  indexSource,
  loadManifest,
  manifestPath,
  rootSource,
  saveManifest,
  scenePath,
  writeGeneratedSources,
  type Manifest,
} from '../src/manifest.js';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'xuemint-motion-manifest-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const one: Manifest = {
  compositions: [
    {
      id: 'title',
      src: 'scenes/Title.tsx',
      export: 'TitleScene',
      width: 1920,
      height: 1080,
      fps: 30,
      durationInFrames: 150,
    },
  ],
};

describe('ManifestSchema', () => {
  it('accepts a composition and keeps its optional props', () => {
    const parsed = ManifestSchema.parse({
      compositions: [{ ...one.compositions[0], props: { title: 'Opening night' } }],
    });
    expect(parsed.compositions[0]!.props).toEqual({ title: 'Opening night' });
  });

  it('refuses two compositions that share an id', () => {
    const result = ManifestSchema.safeParse({ compositions: [one.compositions[0], one.compositions[0]] });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toContain('id');
  });

  it('refuses an id that is not a plain name', () => {
    expect(ManifestSchema.safeParse({ compositions: [{ ...one.compositions[0], id: '2fast' }] }).success).toBe(false);
    expect(ManifestSchema.safeParse({ compositions: [{ ...one.compositions[0], id: 'has space' }] }).success).toBe(false);
  });

  it('refuses a scene path that leaves src/', () => {
    expect(ManifestSchema.safeParse({ compositions: [{ ...one.compositions[0], src: '../Secret.tsx' }] }).success).toBe(false);
    expect(ManifestSchema.safeParse({ compositions: [{ ...one.compositions[0], src: '/etc/passwd' }] }).success).toBe(false);
  });

  it('refuses an export that is not an identifier', () => {
    expect(ManifestSchema.safeParse({ compositions: [{ ...one.compositions[0], export: 'not an identifier' }] }).success).toBe(false);
  });
});

describe('loadManifest', () => {
  it('reads an empty workspace before anyone scaffolded it', async () => {
    await expect(loadManifest(dir)).resolves.toEqual({ compositions: [] });
  });

  it('reports malformed JSON as INVALID_ARGS rather than a crash', async () => {
    await writeFile(manifestPath(dir), '{ not json', 'utf8');
    await expect(loadManifest(dir)).rejects.toMatchObject({ code: 'INVALID_ARGS' });
  });

  it('reports a shape it cannot accept with the offending path', async () => {
    await writeFile(manifestPath(dir), JSON.stringify({ compositions: [{ id: 'x' }] }), 'utf8');
    await expect(loadManifest(dir)).rejects.toMatchObject({ code: 'INVALID_ARGS' });
  });

  it('round-trips through saveManifest', async () => {
    await saveManifest(dir, one);
    await expect(loadManifest(dir)).resolves.toEqual(one);
  });
});

describe('generated sources', () => {
  it('registers one Composition per manifest entry, at its real size and length', () => {
    const source = rootSource(one);
    expect(source).toContain(`import { TitleScene } from './scenes/Title';`);
    expect(source).toContain('id="title"');
    expect(source).toContain('component={TitleScene}');
    expect(source).toContain('width={1920}');
    expect(source).toContain('durationInFrames={150}');
  });

  it('carries the default props so a scene can be driven without editing code', () => {
    const source = rootSource({
      compositions: [{ ...one.compositions[0]!, props: { title: 'Opening night' } }],
    });
    expect(source).toContain('defaultProps={{"title":"Opening night"}}');
  });

  it('omits defaultProps when a composition carries none', () => {
    expect(rootSource(one)).not.toContain('defaultProps');
  });

  it('registers the root exactly once from the entry point', () => {
    expect(indexSource()).toContain("import { registerRoot } from 'remotion';");
    expect(indexSource()).toContain('registerRoot(RemotionRoot);');
  });

  it('writes generated entry files and stages the bundled OFL fonts', async () => {
    await writeGeneratedSources(dir, one);
    const { readFile, stat } = await import('node:fs/promises');
    await expect(readFile(join(dir, 'src', 'Root.tsx'), 'utf8')).resolves.toContain('id="title"');
    await expect(readFile(join(dir, 'src', 'index.ts'), 'utf8')).resolves.toContain("import './fonts';");
    await expect(readFile(join(dir, 'src', 'fonts.ts'), 'utf8')).resolves.toContain('Instrument Serif');
    await expect(stat(join(dir, 'public', 'fonts', 'instrument-serif.woff2'))).resolves.toMatchObject({
      size: expect.any(Number),
    });
    await expect(stat(join(dir, 'public', 'fonts', 'instrument-sans.woff2'))).resolves.toMatchObject({
      size: expect.any(Number),
    });
    await expect(stat(join(dir, 'public', 'fonts', 'jetbrains-mono.woff2'))).resolves.toMatchObject({
      size: expect.any(Number),
    });
  });
});

describe('scenePath', () => {
  it('resolves inside src/', () => {
    expect(scenePath(dir, 'scenes/Title.tsx')).toBe(join(dir, 'src', 'scenes', 'Title.tsx'));
  });

  it('refuses a path that escapes the workspace', () => {
    expect(() => scenePath(dir, '../outside.tsx')).toThrow(/inside src/);
    expect(() => scenePath(dir, '/etc/passwd')).toThrow(/inside src/);
  });
});