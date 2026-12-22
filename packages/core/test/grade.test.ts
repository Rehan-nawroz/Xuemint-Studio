import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GRADE_NONE, parseProject, type Project } from '@xuemint/schema';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectStore, applyBatch, findFilter, mergeProjects, presetOps, type AssetProbe, type Author } from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };
const parents: string[] = [];

async function scratch(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'xuemint-a15-'));
  parents.push(dir);
  return dir;
}

afterEach(async () => {
  for (const dir of parents.splice(0)) await rm(dir, { recursive: true, force: true });
});

const stubProbe = async (_file: string): Promise<AssetProbe> => ({
  kind: 'video',
  duration: 4,
  width: 320,
  height: 180,
  fps: 30,
  hasAudio: false,
});

const IDENTITY_CUBE = [
  'TITLE "Identity"',
  'LUT_3D_SIZE 2',
  'DOMAIN_MIN 0.0 0.0 0.0',
  'DOMAIN_MAX 1.0 1.0 1.0',
  '0 0 0',
  '1 0 0',
  '0 1 0',
  '1 1 0',
  '0 0 1',
  '1 0 1',
  '0 1 1',
  '1 1 1',
].join('\n');

function filmDoc(): Project {
  return parseProject({
    schemaVersion: 3,
    id: 'prj_abc12345',
    name: 'Demo',
    width: 320,
    height: 180,
    fps: 30,
    background: '#0F1F1B',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [{ id: 'ast_1', kind: 'video', path: 'assets/ast_1.mp4', duration: 10, width: 320, height: 180 }],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [{ id: 'clp_a', assetId: 'ast_1', start: 0, duration: 4, in: 0 }],
      },
      { id: 'trk_c1', kind: 'caption', clips: [] },
    ],
  });
}

const clipOf = (doc: Project) => doc.tracks[0]!.clips[0]!;

function run(ops: { op: string; args: Record<string, unknown> }[], doc = filmDoc()): Project {
  return applyBatch(doc, { author: A, ops }).project;
}

describe('clip.add and clip.update with an advanced grade', () => {
  it('adds a clip with a partial grade and fills neutral defaults', () => {
    const doc = filmDoc();
    const next = run(
      [
        {
          op: 'clip.add',
          args: {
            id: 'clp_g',
            trackId: 'trk_v1',
            assetId: 'ast_1',
            start: 5,
            duration: 2,
            grade: { exposure: 1, split: { amount: 0.5, shadows: '#0f4f5c' } },
          },
        },
      ],
      doc,
    );
    const clip = next.tracks[0]!.clips.find((candidate) => candidate.id === 'clp_g')!;
    expect(clip.grade.exposure).toBe(1);
    expect(clip.grade.split).toEqual({ shadows: '#0f4f5c', highlights: '#ffffff', amount: 0.5, balance: 0 });
    expect(clip.grade.levels).toEqual(GRADE_NONE.levels);
    expect(clip.grade.wheels).toEqual(GRADE_NONE.wheels);
    expect(clip.grade.hsl).toEqual(GRADE_NONE.hsl);
    expect(clip.grade.effects).toEqual(GRADE_NONE.effects);
    expect(clip.grade.curves).toEqual(GRADE_NONE.curves);
    expect(clip.grade.lut).toBeNull();
    /* A clip added without a grade stays neutral. */
    expect(clipOf(doc).grade).toEqual(GRADE_NONE);
  });

  it('refuses an advanced grade on a text clip at add time', () => {
    const doc = filmDoc();
    expect(() =>
      run(
        [
          {
            op: 'clip.add',
            args: {
              id: 'clp_t',
              trackId: 'trk_c1',
              start: 0,
              duration: 2,
              text: { value: 'Hi' },
              grade: { exposure: 1 },
            },
          },
        ],
        doc,
      ),
    ).toThrow(/advanced grade is for picture clips/i);
    const neutral = run(
      [
        {
          op: 'clip.add',
          args: {
            id: 'clp_t',
            trackId: 'trk_c1',
            start: 0,
            duration: 2,
            text: { value: 'Hi' },
            grade: { exposure: 0 },
          },
        },
      ],
      doc,
    );
    expect(neutral.tracks[1]!.clips[0]!.grade).toEqual(GRADE_NONE);
  });

  it('merges clip.update grade patches section by section and clears the LUT with null', () => {
    let doc = filmDoc();
    doc = run(
      [{ op: 'clip.update', args: { clipId: 'clp_a', grade: { exposure: 1, levels: { inBlack: 0.1 } } } }],
      doc,
    );
    expect(clipOf(doc).grade.exposure).toBe(1);
    expect(clipOf(doc).grade.levels).toEqual({ inBlack: 0.1, inWhite: 1, gamma: 1, outBlack: 0, outWhite: 1 });

    doc = run(
      [
        {
          op: 'clip.update',
          args: {
            clipId: 'clp_a',
            grade: {
              levels: { gamma: 2 },
              curves: { master: [{ x: 0, y: 0 }, { x: 1, y: 0.9 }] },
              hsl: { red: { saturation: -0.5 } },
              wheels: { lift: { b: 0.1 } },
            },
          },
        },
      ],
      doc,
    );
    expect(clipOf(doc).grade.exposure).toBe(1);
    expect(clipOf(doc).grade.levels).toEqual({ inBlack: 0.1, inWhite: 1, gamma: 2, outBlack: 0, outWhite: 1 });
    expect(clipOf(doc).grade.curves.master).toEqual([{ x: 0, y: 0 }, { x: 1, y: 0.9 }]);
    expect(clipOf(doc).grade.curves.red).toEqual([]);
    expect(clipOf(doc).grade.hsl.red).toEqual({ hue: 0, saturation: -0.5, luminance: 0 });
    expect(clipOf(doc).grade.wheels.lift).toEqual({ r: 0, g: 0, b: 0.1 });

    doc = run([{ op: 'clip.update', args: { clipId: 'clp_a', grade: { lut: { id: 'lut_1' } } } }], doc);
    expect(clipOf(doc).grade.lut).toEqual({ id: 'lut_1', intensity: 1 });
    doc = run([{ op: 'clip.update', args: { clipId: 'clp_a', grade: { lut: { intensity: 0.4 } } } }], doc);
    expect(clipOf(doc).grade.lut).toEqual({ id: 'lut_1', intensity: 0.4 });
    doc = run([{ op: 'clip.update', args: { clipId: 'clp_a', grade: { lut: null } } }], doc);
    expect(clipOf(doc).grade.lut).toBeNull();
    /* Clearing the LUT leaves the other sections alone. */
    expect(clipOf(doc).grade.exposure).toBe(1);
    expect(clipOf(doc).grade.hsl.red.saturation).toBe(-0.5);
  });

  it('refuses invalid grade patches and grades on text clips at update time', () => {
    let doc = filmDoc();
    expect(() =>
      run([{ op: 'clip.update', args: { clipId: 'clp_a', grade: { exposure: 9 } } }], doc),
    ).toThrow(/INVALID_ARGS|Invalid/i);
    expect(() =>
      run([{ op: 'clip.update', args: { clipId: 'clp_a', grade: { levels: { inBlack: 0.6, inWhite: 0.3 } } } }], doc),
    ).toThrow(/Invalid colour grade/i);
    doc = run(
      [
        {
          op: 'clip.add',
          args: { id: 'clp_t', trackId: 'trk_c1', start: 0, duration: 2, text: { value: 'Hi' } },
        },
      ],
      doc,
    );
    expect(() =>
      run([{ op: 'clip.update', args: { clipId: 'clp_t', grade: { vibrance: 0.4 } } }], doc),
    ).toThrow(/advanced grade is for picture clips/i);
    expect(() =>
      run([{ op: 'clip.update', args: { clipId: 'clp_t', grade: { lut: { id: 'lut_1' } } } }], doc),
    ).toThrow(/advanced grade is for picture clips/i);
  });
});

describe('mergeProjects with grades and LUTs', () => {
  it('keeps an untouched side\'s grade and combines LUT records', () => {
    const base = filmDoc();
    const ours = run([{ op: 'clip.update', args: { clipId: 'clp_a', grade: { exposure: 1 } } }], base);
    const theirs = run([{ op: 'clip.update', args: { clipId: 'clp_a', look: 'warm' } }], base);
    const lut = {
      id: 'lut_1',
      name: 'Identity',
      path: 'luts/lut_1.cube',
      size: 2,
      sha256: 'b'.repeat(64),
    };
    const withLut: Project = { ...theirs, luts: [lut] };
    const merged = mergeProjects(base, ours, withLut);
    expect(merged.conflicts).toEqual([]);
    expect(clipOf(merged.project).grade.exposure).toBe(1);
    expect(clipOf(merged.project).look).toBe('warm');
    expect(merged.project.luts).toEqual([lut]);
  });

  it('reports a conflict when both sides change the grade and keeps ours', () => {
    const base = filmDoc();
    const ours = run([{ op: 'clip.update', args: { clipId: 'clp_a', grade: { exposure: 1 } } }], base);
    const theirs = run([{ op: 'clip.update', args: { clipId: 'clp_a', grade: { exposure: -1 } } }], base);
    const merged = mergeProjects(base, ours, theirs);
    expect(clipOf(merged.project).grade.exposure).toBe(1);
    expect(merged.conflicts.some((conflict) => conflict.path.endsWith('/grade'))).toBe(true);
  });
});

describe('ProjectStore.importLut and lut.remove', () => {
  it('copies the .cube, records its size and name, dedupes by sha256 and lists a history entry', async () => {
    const dir = await scratch();
    const source = join(dir, 'Teal Orange.cube');
    await writeFile(source, IDENTITY_CUBE);
    const projectDir = join(dir, 'film');
    const store = await ProjectStore.open(projectDir, { probe: stubProbe });
    const lut = await store.importLut(source, A);
    expect(lut).toMatchObject({ name: 'Teal Orange', path: `luts/${lut.id}.cube`, size: 2 });
    expect(lut.id).toMatch(/^lut_/);
    expect(lut.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(await readFile(join(projectDir, lut.path))).toEqual(await readFile(source));
    const again = await store.importLut(source, A);
    expect(again.id).toBe(lut.id);
    expect(store.read().luts).toHaveLength(1);
    expect(store.read().revision).toBe(1);
    expect(store.history().at(-1)!.ops[0]).toMatchObject({
      op: 'lut.import',
      args: { lutId: lut.id, name: 'Teal Orange', path: lut.path, size: 2 },
    });

    /* A custom name is kept and trimmed to 100 characters. */
    const renamed = join(dir, 'copy.cube');
    await writeFile(renamed, IDENTITY_CUBE.replace('Identity', 'Identity 2'));
    const second = await store.importLut(renamed, A, `  ${'x'.repeat(140)}  `);
    expect(second.name).toHaveLength(100);
    expect(second.id).not.toBe(lut.id);
    expect(store.read().luts).toHaveLength(2);

    /* lut.remove drops the record and keeps the file, like font.remove. */
    const afterRemove = run([{ op: 'lut.remove', args: { lutId: second.id } }], store.read());
    expect(afterRemove.luts.map((entry) => entry.id)).toEqual([lut.id]);
    expect(await readFile(join(projectDir, second.path))).toEqual(await readFile(renamed));
    expect(() => run([{ op: 'lut.remove', args: { lutId: 'lut_nope' } }], store.read())).toThrow(/not imported/i);

    await store.undo();
    expect(store.read().luts).toEqual([lut]);
    await store.undo();
    expect(store.read().luts).toEqual([]);
    await store.close();
  });

  it('refuses non-cube files, over-sized files, 1D LUTs and bad tables', async () => {
    const dir = await scratch();
    const projectDir = join(dir, 'film');
    const store = await ProjectStore.open(projectDir, { probe: stubProbe });
    const textFile = join(dir, 'notes.txt');
    await writeFile(textFile, 'hello');
    await expect(store.importLut(textFile)).rejects.toThrow(/not a \.cube LUT/);
    const oneD = join(dir, 'one.cube');
    await writeFile(oneD, 'LUT_1D_SIZE 4\n0 0 0\n');
    await expect(store.importLut(oneD)).rejects.toThrow(/1D .cube LUT is not supported/i);
    const bad = join(dir, 'bad.cube');
    await writeFile(bad, 'TITLE "bad"\nLUT_3D_SIZE 2\n0 0 0\n');
    await expect(store.importLut(bad)).rejects.toThrow(/needs 8/);
    expect(() => run([{ op: 'lut.remove', args: { lutId: 'lut_x' } }], store.read())).toThrow(/not imported/i);
    expect(store.read().luts).toEqual([]);
    expect(store.read().revision).toBe(0);
    await store.close();
  });
});

describe('filter presets with an advanced grade', () => {
  it('expands the new grade presets into clip.update operations that apply', () => {
    const teal = findFilter('filter-teal-orange')!;
    expect(teal.grade).toBeDefined();
    const doc = filmDoc();
    const ops = presetOps(doc, { preset: 'filter-teal-orange' });
    expect(ops.length).toBeGreaterThan(0);
    expect(ops[0]!.args.grade).toEqual(teal.grade);
    const next = applyBatch(doc, { author: A, ops }).project;
    expect(clipOf(next).grade.split).toEqual({ shadows: '#0f4f5c', highlights: '#ffb469', amount: 0.45, balance: 0 });
    expect(clipOf(next).grade.vibrance).toBe(0.15);
    expect(clipOf(next).look).toBe('none');

    const noir = applyBatch(doc, { author: A, ops: presetOps(doc, { preset: 'filter-noir-curve' }) }).project;
    expect(clipOf(noir).look).toBe('mono');
    expect(clipOf(noir).grade.curves.master).toHaveLength(4);
    expect(clipOf(noir).grade.effects.grain).toBe(0.2);

    const grain = applyBatch(doc, { author: A, ops: presetOps(doc, { preset: 'filter-film-grain' }) }).project;
    expect(clipOf(grain).grade.effects.grain).toBe(0.35);
    expect(clipOf(grain).grade.effects.vignette).toBe(0.35);
    expect(clipOf(grain).grade.wheels.lift.b).toBe(0.04);

    const glow = applyBatch(doc, { author: A, ops: presetOps(doc, { preset: 'filter-glow' }) }).project;
    expect(clipOf(glow).grade.effects.glow).toBe(0.45);
    expect(clipOf(glow).grade.effects.glowRadius).toBe(24);
    expect(clipOf(glow).grade.split.shadows).toBe('#33284d');
  });

  it('leaves legacy presets without a grade field', () => {
    const ops = presetOps(filmDoc(), { preset: 'filter-golden' });
    expect(ops[0]!.args).not.toHaveProperty('grade');
    expect(findFilter('filter-golden')!.grade).toBeUndefined();
  });
});
