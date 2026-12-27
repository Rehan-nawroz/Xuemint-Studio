import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseProject, type Font, type Project } from '@xuemint/schema';
import { captionsToAss, compile, prepareFonts } from '../src/index.js';
import { variableFont } from './variable-font.js';

const variableFontRecord: Font = {
  id: 'fnt_var',
  family: 'TestVar',
  path: 'fonts/fnt_var.ttf',
  sha256: 'a'.repeat(64),
  axes: [{ tag: 'wght', min: 100, default: 400, max: 900, name: 'Weight' }],
};

const staticFontRecord: Font = {
  id: 'fnt_plain',
  family: 'Plain',
  path: 'fonts/fnt_plain.ttf',
  sha256: 'b'.repeat(64),
  axes: [],
};

function projectWith(style: Record<string, unknown>, text: Record<string, unknown> = {}, fonts: Font[] = [variableFontRecord]): Project {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_abc12345',
    name: 'Demo',
    width: 320,
    height: 180,
    fps: 10,
    background: '#0F1F1B',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    fonts,
    tracks: [
      {
        id: 'trk_c1',
        kind: 'caption',
        caption: style,
        clips: [{ id: 'clp_cap', start: 0, duration: 1, text: { value: 'Hi', ...text } }],
      },
    ],
  });
}

function styleLines(ass: string): string[] {
  return ass.split('\n').filter((line) => line.startsWith('Style:'));
}

function dialogueLines(ass: string): string[] {
  return ass.split('\n').filter((line) => line.startsWith('Dialogue:'));
}

describe('ASS variable-font instance families (A32)', () => {
  it('names the static instance family when a bundled variable font has axis values', () => {
    const ass = captionsToAss(
      projectWith({ fontFamily: 'TestVar', fontVariations: [{ axis: 'wght', value: 700 }] }),
      { width: 320, height: 180 },
    );
    expect(styleLines(ass)[0]).toContain('Style: T0,TestVar XV wght700,');
  });

  it('keeps the base family for the default instance and gives overrides their own style line', () => {
    const ass = captionsToAss(
      projectWith(
        { fontFamily: 'TestVar', fontVariations: [{ axis: 'wght', value: 700 }] },
        { fontVariations: [{ axis: 'wght', value: 300 }, { axis: 'wdth', value: 80 }] },
      ),
      { width: 320, height: 180 },
    );
    const styles = styleLines(ass);
    expect(styles.some((line) => line.includes('TestVar XV wght300 wdth80'))).toBe(true);
    expect(styles.some((line) => line.includes('wght700'))).toBe(false);

    const cleared = captionsToAss(
      projectWith({ fontFamily: 'TestVar', fontVariations: [{ axis: 'wght', value: 700 }] }, { fontVariations: [] }),
      { width: 320, height: 180 },
    );
    expect(styleLines(cleared).some((line) => line.includes(',TestVar,'))).toBe(true);
    expect(styleLines(cleared).some((line) => line.includes('TestVar XV'))).toBe(false);
  });

  it('leaves static bundled fonts and unbundled families alone', () => {
    const staticAss = captionsToAss(
      projectWith({ fontFamily: 'Plain', fontVariations: [{ axis: 'wght', value: 700 }] }, {}, [staticFontRecord]),
      { width: 320, height: 180 },
    );
    expect(styleLines(staticAss)[0]).toContain('Style: T0,Plain,');
    const unbundled = captionsToAss(
      projectWith({ fontFamily: 'Inter', fontVariations: [{ axis: 'wght', value: 700 }] }, {}, []),
      { width: 320, height: 180 },
    );
    expect(styleLines(unbundled)[0]).toContain('Style: T0,Inter,');
  });

  it('maps a run that names the variable family to the style instance', () => {
    const ass = captionsToAss(
      projectWith(
        { fontFamily: 'TestVar', fontVariations: [{ axis: 'wght', value: 700 }] },
        { runs: [{ start: 0, end: 2, fontFamily: 'TestVar' }] },
      ),
      { width: 320, height: 180 },
    );
    expect(dialogueLines(ass)[0]).toContain('\\fnTestVar XV wght700');
  });
});

describe('compile fontsDir (A32)', () => {
  it('uses the prepared fonts directory when given and the project fonts folder otherwise', () => {
    const doc = projectWith({ fontFamily: 'TestVar' });
    const plain = compile(doc, { projectDir: '/tmp/film' });
    expect(plain.filterComplex).toContain("fontsdir='/tmp/film/fonts'");
    const prepared = compile(doc, { projectDir: '/tmp/film', fontsDir: '/tmp/film/.xuemint/fonts' });
    expect(prepared.filterComplex).toContain("fontsdir='/tmp/film/.xuemint/fonts'");
  });
});

const parents: string[] = [];

async function scratch(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'xuemint-a32-render-'));
  parents.push(dir);
  return dir;
}

afterEach(async () => {
  for (const dir of parents.splice(0)) await rm(dir, { recursive: true, force: true });
});

describe('prepareFonts (A32)', () => {
  it('copies bundled fonts and writes one static instance per requested axis set, then cleans up', async () => {
    const dir = await scratch();
    await mkdir(join(dir, 'fonts'), { recursive: true });
    await writeFile(join(dir, 'fonts', 'fnt_var.ttf'), variableFont());
    await writeFile(join(dir, 'fonts', 'fnt_plain.ttf'), variableFont());
    const doc = parseProject({
      ...projectWith(
        { fontFamily: 'TestVar', fontVariations: [{ axis: 'wght', value: 700 }] },
        { fontVariations: [{ axis: 'wght', value: 300 }] },
        [variableFontRecord, staticFontRecord],
      ),
    });
    const prepared = await prepareFonts(doc, { projectDir: dir });
    expect(prepared.dir).toBe(join(dir, '.xuemint', 'fonts'));
    expect(Object.keys(prepared.files).sort()).toEqual(['Plain', 'TestVar', 'TestVar XV wght300', 'TestVar XV wght700']);
    const instance = await readFile(prepared.files['TestVar XV wght700']!);
    expect(instance.length).toBeGreaterThan(0);
    expect(instance.length).not.toBe((await readFile(join(dir, 'fonts', 'fnt_var.ttf'))).length);
    await prepared.cleanup();
    await expect(stat(prepared.dir!)).rejects.toThrow();
  });

  it('returns no directory when the project bundles no fonts', async () => {
    const dir = await scratch();
    const prepared = await prepareFonts(projectWith({ fontFamily: 'Inter' }, {}, []), { projectDir: dir });
    expect(prepared.dir).toBeNull();
    expect(prepared.files).toEqual({});
    await prepared.cleanup();
  });
});
